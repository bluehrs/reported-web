/**
 * @jest-environment node
 */
import Anthropic from '@anthropic-ai/sdk';
import sharp from 'sharp';
import analyzeBikePhoto, {
  ANALYSIS_SCHEMA,
  MODEL,
  deriveConditions,
  sanitizeAnalysis,
} from './analyzeBikePhoto.js';

const makePhoto = ({ width = 4000, height = 3000 } = {}) =>
  sharp({
    create: { width, height, channels: 3, background: '#3366cc' },
  })
    .jpeg()
    .toBuffer();

const OK = { status: 'ok', rusted: false };

const ANALYSIS = {
  isBike: true,
  targetBike: 'front bike, center, blue frame',
  otherBikesVisible: true,
  parts: {
    frame: { status: 'ok', rusted: true },
    front_wheel: OK,
    rear_wheel: { status: 'missing', rusted: false },
    handlebars: { status: 'ok', rusted: true },
    seat: OK,
    pedals: OK,
    chain: { status: 'ok', rusted: true },
  },
  rustOverHalf: true,
  unusableOrCrushed: false,
  colorBrand: 'Blue Trek',
  chainedTo: 'parking_meter',
  bikeLocation: null,
  description: 'Blue Trek locked to a parking meter. Rear wheel missing.',
};

const makeClient = response => ({
  beta: {
    messages: {
      create: jest.fn(async () => ({
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: JSON.stringify(ANALYSIS) }],
        ...response,
      })),
    },
  },
});

describe('analyzeBikePhoto', () => {
  it('sends a downsized JPEG and the schema, and returns the fields', async () => {
    const client = makeClient();
    const fields = await analyzeBikePhoto({
      client,
      buffer: await makePhoto(),
    });

    expect(fields).toEqual({
      ...ANALYSIS,
      // From the parts, in 311's order. The missing rear wheel is both
      // Missing Parts and Unusable.
      conditions: ['missing_parts', 'rusted', 'unusable'],
    });

    const request = client.beta.messages.create.mock.calls[0][0];
    expect(request.model).toBe(MODEL);
    expect(request.fallbacks).toBe('default');
    expect(request.betas).toEqual(['server-side-fallback-2026-07-01']);
    expect(request.output_config.format).toEqual({
      type: 'json_schema',
      schema: ANALYSIS_SCHEMA,
    });

    const image = request.messages[0].content[0];
    expect(image.source.media_type).toBe('image/jpeg');
    const sent = await sharp(
      Buffer.from(image.source.data, 'base64'),
    ).metadata();
    expect(Math.max(sent.width, sent.height)).toBe(1568);
    expect(sent.exif).toBeUndefined();
  });

  it('answers 400 for bytes that are not a readable image', async () => {
    const client = makeClient();
    await expect(
      analyzeBikePhoto({ client, buffer: Buffer.from('not an image') }),
    ).rejects.toMatchObject({ status: 400 });
    expect(client.beta.messages.create).not.toHaveBeenCalled();
  });

  it('answers 422 when the model refuses', async () => {
    const client = makeClient({ stop_reason: 'refusal', content: [] });
    await expect(
      analyzeBikePhoto({ client, buffer: await makePhoto() }),
    ).rejects.toMatchObject({ status: 422 });
  });

  it('answers 502, not the API status, when the API call fails', async () => {
    const client = makeClient();
    client.beta.messages.create.mockRejectedValue(
      new Anthropic.APIError(401, {}, 'invalid x-api-key', new Headers()),
    );
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await expect(
      analyzeBikePhoto({ client, buffer: await makePhoto() }),
    ).rejects.toMatchObject({ status: 502 });
    console.error.mockRestore();
  });
});

describe('deriveConditions', () => {
  const allOk = {
    frame: OK,
    front_wheel: OK,
    rear_wheel: OK,
    handlebars: OK,
    seat: OK,
    pedals: OK,
    chain: OK,
  };
  const conditionsFor = ({
    parts = {},
    rustOverHalf = false,
    unusableOrCrushed = false,
  } = {}) =>
    deriveConditions({
      parts: { ...allOk, ...parts },
      rustOverHalf,
      unusableOrCrushed,
    });

  it('finds no condition on a whole bike', () => {
    expect(conditionsFor()).toEqual([]);
  });

  it('does not count a part hidden behind another bike as missing', () => {
    expect(
      conditionsFor({
        parts: {
          rear_wheel: { status: 'not_visible', rusted: false },
          chain: { status: 'not_visible', rusted: false },
        },
      }),
    ).toEqual([]);
  });

  it.each([
    'frame',
    'front_wheel',
    'rear_wheel',
    'handlebars',
    'seat',
    'pedals',
    'chain',
  ])('counts a missing %s as Missing Parts and Unusable', part => {
    expect(
      conditionsFor({
        parts: { [part]: { status: 'missing', rusted: false } },
      }),
    ).toEqual(['missing_parts', 'unusable']);
  });

  it('counts a damaged wheel or frame, but not a damaged seat', () => {
    const damaged = { status: 'damaged', rusted: false };
    expect(conditionsFor({ parts: { seat: damaged } })).toEqual([]);
    expect(conditionsFor({ parts: { front_wheel: damaged } })).toEqual([
      'damaged',
    ]);
  });

  it('needs a rusted chain and rust on over half the bike for Rusted', () => {
    const rustyChain = { chain: { status: 'ok', rusted: true } };
    expect(conditionsFor({ parts: rustyChain })).toEqual([]);
    expect(conditionsFor({ rustOverHalf: true })).toEqual([]);
    expect(conditionsFor({ parts: rustyChain, rustOverHalf: true })).toEqual([
      'rusted',
    ]);
  });

  it('lists every condition met, in the order of the 311 form', () => {
    expect(
      conditionsFor({
        parts: {
          frame: { status: 'damaged', rusted: true },
          chain: { status: 'missing', rusted: false },
        },
        unusableOrCrushed: true,
      }),
    ).toEqual(['damaged', 'missing_parts', 'unusable']);
  });

  it('marks a crushed bike Unusable with no part missing', () => {
    expect(conditionsFor({ unusableOrCrushed: true })).toEqual(['unusable']);
  });
});

describe('sanitizeAnalysis', () => {
  it('drops values outside the form choices and cuts long text', () => {
    const fields = sanitizeAnalysis({
      isBike: true,
      targetBike: 'front bike',
      parts: { frame: { status: 'stolen', rusted: 'yes' } },
      colorBrand: ` ${'x'.repeat(500)} `,
      chainedTo: 'fire hydrant',
      bikeLocation: 'opposite',
      description: 42,
    });
    expect(fields).toMatchObject({
      isBike: true,
      otherBikesVisible: false,
      colorBrand: 'x'.repeat(100),
      conditions: [],
      chainedTo: null,
      bikeLocation: 'opposite',
      description: '',
    });
    // An unknown status and every absent part become not visible.
    expect(Object.values(fields.parts)).toEqual(
      Array(7).fill({ status: 'not_visible', rusted: false }),
    );
  });

  it('reports no part and no condition when there is no bike', () => {
    const fields = sanitizeAnalysis({
      ...ANALYSIS,
      isBike: false,
      unusableOrCrushed: true,
    });
    expect(fields.conditions).toEqual([]);
    expect(Object.values(fields.parts)).toEqual(
      Array(7).fill({ status: 'not_visible', rusted: false }),
    );
  });
});
