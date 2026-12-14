/**
 * @jest-environment node
 */
import Anthropic from '@anthropic-ai/sdk';
import sharp from 'sharp';
import analyzeBikePhoto, {
  ANALYSIS_SCHEMA,
  MODEL,
  sanitizeAnalysis,
} from './analyzeBikePhoto.js';

const makePhoto = ({ width = 4000, height = 3000 } = {}) =>
  sharp({
    create: { width, height, channels: 3, background: '#3366cc' },
  })
    .jpeg()
    .toBuffer();

const ANALYSIS = {
  isBike: true,
  colorBrand: 'Blue Trek',
  conditions: ['rusted', 'missing_parts'],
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
      // 311's order: Missing Parts before Rusted.
      conditions: ['missing_parts', 'rusted'],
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
    const sent = await sharp(Buffer.from(image.source.data, 'base64'))
      .metadata();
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
    console.error.mockRestore(); // eslint-disable-line no-console
  });
});

describe('sanitizeAnalysis', () => {
  it('drops values outside the form choices and cuts long text', () => {
    expect(
      sanitizeAnalysis({
        isBike: 'yes',
        colorBrand: ` ${'x'.repeat(500)} `,
        conditions: ['rusted', 'rusted', 'stolen'],
        chainedTo: 'fire hydrant',
        bikeLocation: 'opposite',
        description: 42,
      }),
    ).toEqual({
      isBike: false,
      colorBrand: 'x'.repeat(100),
      conditions: ['rusted'],
      chainedTo: null,
      bikeLocation: 'opposite',
      description: '',
    });
  });
});
