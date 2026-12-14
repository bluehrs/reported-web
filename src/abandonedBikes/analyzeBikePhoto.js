import Anthropic from '@anthropic-ai/sdk';
import sharp from 'sharp';
import {
  BIKE_LOCATIONS,
  CHAINED_TO,
  CONDITIONS,
  MAX_COLOR_BRAND_LENGTH,
  MAX_DESCRIPTION_LENGTH,
  PART_STATUSES,
  PARTS,
} from './constants.js';

export const MODEL = 'claude-opus-5-5';

// Claude reads images at about 1568 px on the long edge. A larger photo costs
// more upload time and gives no more detail.
const MAX_IMAGE_EDGE = 1568;

const MAX_TARGET_BIKE_LENGTH = 200;

const keysOf = list => list.map(({ key }) => key);

const PART_SCHEMA = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: keysOf(PART_STATUSES) },
    rusted: { type: 'boolean' },
  },
  required: ['status', 'rusted'],
  additionalProperties: false,
};

// The JSON shape Claude must return. Structured outputs guarantee the shape;
// `sanitizeAnalysis` still checks the values, because the page trusts them.
// `targetBike` comes first, so the model names the bike it checks before it
// checks any part.
export const ANALYSIS_SCHEMA = {
  type: 'object',
  properties: {
    isBike: {
      type: 'boolean',
      description: 'True if the photo shows a bicycle.',
    },
    targetBike: {
      type: 'string',
      description:
        'The bike you checked: where it is in the photo and its color, e.g. "front bike, left of center, blue frame". Empty if no bike.',
    },
    otherBikesVisible: {
      type: 'boolean',
      description: 'True if any other bike shows in the photo.',
    },
    parts: {
      type: 'object',
      properties: Object.fromEntries(
        PARTS.map(({ key }) => [key, PART_SCHEMA]),
      ),
      required: keysOf(PARTS),
      additionalProperties: false,
    },
    rustOverHalf: {
      type: 'boolean',
      description:
        'True if rust covers more than half of the target bike, including handlebars, pedals, and frame.',
    },
    unusableOrCrushed: {
      type: 'boolean',
      description: 'True if the target bike is crushed or clearly unusable.',
    },
    colorBrand: {
      type: 'string',
      description:
        'The main color and, if legible, the brand of the target bike, e.g. "Blue Trek". Empty if no bike.',
    },
    // Structured outputs reject an `enum` under `type: ['string', 'null']`,
    // so a choice that can be null is an `anyOf`.
    chainedTo: {
      anyOf: [{ type: 'string', enum: keysOf(CHAINED_TO) }, { type: 'null' }],
      description: 'What the target bike is locked to, or null if not visible.',
    },
    bikeLocation: {
      anyOf: [
        { type: 'string', enum: keysOf(BIKE_LOCATIONS) },
        { type: 'null' },
      ],
      description:
        'Where the bike is relative to the nearest street address, or null if the photo does not show it.',
    },
    description: {
      type: 'string',
      description:
        'One to three plain sentences for the 311 description field.',
    },
  },
  required: [
    'isBike',
    'targetBike',
    'otherBikesVisible',
    'parts',
    'rustOverHalf',
    'unusableOrCrushed',
    'colorBrand',
    'chainedTo',
    'bikeLocation',
    'description',
  ],
  additionalProperties: false,
};

const describeChoices = list =>
  list
    .map(
      ({ key, label, hint }) => `- ${key}: ${label}${hint ? ` (${hint})` : ''}`,
    )
    .join('\n');

export const SYSTEM_PROMPT = `You fill in New York City's 311 report for an abandoned bike chained to public property. You look at one photo and return the form fields as JSON.

Step 1: Choose the target bike.
The photo is about one bike: usually the bike nearest the camera, the most central, and the sharpest. Other bikes often stand behind it or are locked to the same rack or pole. Describe the target bike in targetBike. Check only the target bike in all later steps. Set otherBikesVisible to true if any other bike shows.

Step 2: Check each part of the target bike.
${describeChoices(PARTS)}

Before you give a part a status, trace it to the target bike's frame. A wheel belongs to the target bike only if it sits in the target bike's fork or rear dropouts. Handlebars belong to it only if they sit in its stem. A wheel, seat, or handlebar of a bike behind the target can show through the target's frame. That part does not belong to the target bike.

For each part, find the place on the target bike where the part attaches:
- Seat: the top end of the seat tube, the tube that rises from the pedals toward the seat.
- Front wheel: the fork dropouts.
- Rear wheel: the rear dropouts.
- Handlebars: the stem on top of the fork.
- Pedals: the ends of the crank arms.
- Chain: the chainring next to the pedals.
Decide the status from that place. A strap, cord, bag, or lock that hangs on the place does not stand in for the part.

Give each part one status:
- ok: the part is on the target bike and is not visibly damaged.
- missing: the place where the part attaches shows, and the part is not there. Examples: an open seat tube with no seat post rising from it, an empty fork or dropouts, a stem with no handlebars, a bare crank arm with no pedal, a chainring with no chain.
- damaged: the part is on the target bike but is bent, broken, or crushed. Examples: bent rims, broken or missing spokes, a bent fork or frame, twisted handlebars, a broken pedal.
- not_visible: the place where the part attaches is hidden, so you cannot tell. Use this only when another bike, a pole, or the edge of the photo hides that place. If the place shows and is empty, the status is missing, even when other objects hide some of the area around it.

Set rusted to true for a part only if rust clearly shows on that part. A flat tire alone is not damage.

Step 3: Overall condition.
Set rustOverHalf to true only if rust covers more than half of the target bike, including handlebars, pedals, and frame. Set unusableOrCrushed to true if the target bike is crushed, or is so broken that no one could ride it. A missing part also makes the bike unusable, and the server adds that rule itself, so judge only crushing and other damage here.

Step 4: The other fields.
What the bike is chained to:
${describeChoices(CHAINED_TO)}

Bike location relative to the street address:
${describeChoices(BIKE_LOCATIONS)}

Use null for chainedTo or bikeLocation when the photo does not show it. Most photos do not show bikeLocation.

Write the description for a City inspector who must find the bike. State the color and brand of the target bike, what it is locked to, and its missing, damaged, and rusted parts. If other bikes are near it, say how to tell the target bike apart. Do not invent an address or details you cannot see. Keep it under 400 characters.

If the photo shows no bicycle, set isBike to false, leave targetBike, colorBrand, and description empty, and give every part the status not_visible.`;

// The parts that count toward "Damaged", from 311's text: handlebars,
// pedals, spokes, frame, or rims. A damaged seat or chain does not count.
const DAMAGEABLE_PARTS = [
  'handlebars',
  'pedals',
  'front_wheel',
  'rear_wheel',
  'frame',
];

/**
 * Turn the part-by-part check into 311's conditions, in 311's order. A part
 * that is not visible counts toward no condition.
 *
 * A missing part of any of the seven parts, the seat and front wheel
 * included, is both "Missing Parts" and "Unusable": no one can ride a bike
 * with a part gone. 311's own text for "Missing Parts" names fewer parts.
 */
export const deriveConditions = ({
  parts,
  rustOverHalf,
  unusableOrCrushed,
}) => {
  const has = (keys, status) => keys.some(key => parts[key]?.status === status);
  const anyMissing = has(keysOf(PARTS), 'missing');
  const met = {
    damaged: has(DAMAGEABLE_PARTS, 'damaged'),
    missing_parts: anyMissing,
    // 311: "Rusted bicycle chain and over 50% of the bike".
    rusted: parts.chain?.rusted === true && rustOverHalf === true,
    unusable: anyMissing || unusableOrCrushed === true,
  };
  return keysOf(CONDITIONS).filter(key => met[key]);
};

/**
 * Keep only the values the page can show. A value outside the form's choices
 * becomes empty, and text is cut to 311's limits. The conditions come from the
 * parts, not from the model.
 */
export const sanitizeAnalysis = raw => {
  const pick = (value, list) =>
    list.some(({ key }) => key === value) ? value : null;
  const text = (value, maxLength) =>
    typeof value === 'string' ? value.trim().slice(0, maxLength) : '';

  const isBike = raw?.isBike === true;
  const parts = Object.fromEntries(
    PARTS.map(({ key }) => {
      const part = raw?.parts?.[key];
      return [
        key,
        {
          status:
            (isBike && pick(part?.status, PART_STATUSES)) || 'not_visible',
          rusted: isBike && part?.rusted === true,
        },
      ];
    }),
  );
  const rustOverHalf = isBike && raw?.rustOverHalf === true;
  const unusableOrCrushed = isBike && raw?.unusableOrCrushed === true;

  return {
    isBike,
    targetBike: text(raw?.targetBike, MAX_TARGET_BIKE_LENGTH),
    otherBikesVisible: raw?.otherBikesVisible === true,
    parts,
    rustOverHalf,
    unusableOrCrushed,
    colorBrand: text(raw?.colorBrand, MAX_COLOR_BRAND_LENGTH),
    conditions: deriveConditions({ parts, rustOverHalf, unusableOrCrushed }),
    chainedTo: pick(raw?.chainedTo, CHAINED_TO),
    bikeLocation: pick(raw?.bikeLocation, BIKE_LOCATIONS),
    description: text(raw?.description, MAX_DESCRIPTION_LENGTH),
  };
};

const analysisError = (status, message) => {
  const error = new Error(message);
  Object.defineProperty(error, 'message', { enumerable: true, value: message });
  error.status = status;
  return error;
};

// Turn a phone photo into a small JPEG. `rotate()` applies the EXIF
// orientation, so Claude sees the photo upright. The output has no metadata,
// so the photo's GPS position does not leave the server.
export const prepareImage = buffer =>
  sharp(buffer)
    .rotate()
    .resize({
      width: MAX_IMAGE_EDGE,
      height: MAX_IMAGE_EDGE,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .jpeg({ quality: 85 })
    .toBuffer();

/**
 * Ask Claude to read the 311 form fields from a photo of a bike.
 *
 * `client` is an `@anthropic-ai/sdk` client. It is injected, so tests can
 * pass a stub.
 */
export default async function analyzeBikePhoto({ client, buffer }) {
  let jpeg;
  try {
    jpeg = await prepareImage(buffer);
  } catch {
    throw analysisError(400, 'That photo could not be read. Try a JPEG.');
  }

  let response;
  try {
    response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      // A refusal on this model is retried on the fallback the API picks.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: {
        // The part-by-part check is careful visual work, so it gets more
        // thinking than the default `medium`.
        effort: 'high',
        format: { type: 'json_schema', schema: ANALYSIS_SCHEMA },
      },
      system: SYSTEM_PROMPT,
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'image',
              source: {
                type: 'base64',
                media_type: 'image/jpeg',
                data: jpeg.toString('base64'),
              },
            },
            { type: 'text', text: 'Fill in the 311 form from this photo.' },
          ],
        },
      ],
    });
  } catch (error) {
    // An API error carries the API's own status. A 401 from a bad key must
    // not reach the page, which reads a 401 as an expired session.
    if (error instanceof Anthropic.APIError) {
      console.error('[abandoned-bikes] analysis request failed', {
        status: error.status,
        message: error.message,
      });
      throw analysisError(502, 'The photo analysis service failed.');
    }
    throw error;
  }

  if (response.stop_reason === 'refusal') {
    throw analysisError(422, 'The photo could not be analyzed.');
  }
  if (response.stop_reason === 'max_tokens') {
    throw analysisError(502, 'The photo analysis did not finish.');
  }

  const textBlock = response.content.find(block => block.type === 'text');
  let raw;
  try {
    raw = JSON.parse(textBlock?.text);
  } catch {
    throw analysisError(502, 'The photo analysis returned no result.');
  }

  return sanitizeAnalysis(raw);
}
