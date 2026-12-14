import Anthropic from '@anthropic-ai/sdk';
import sharp from 'sharp';
import {
  BIKE_LOCATIONS,
  CHAINED_TO,
  CONDITIONS,
  MAX_COLOR_BRAND_LENGTH,
  MAX_DESCRIPTION_LENGTH,
} from './constants.js';

export const MODEL = 'claude-opus-5-5';

// Claude reads images at about 1568 px on the long edge. A larger photo costs
// more upload time and gives no more detail.
const MAX_IMAGE_EDGE = 1568;

const keysOf = list => list.map(({ key }) => key);

// The JSON shape Claude must return. Structured outputs guarantee the shape;
// `sanitizeAnalysis` still checks the values, because the page trusts them.
export const ANALYSIS_SCHEMA = {
  type: 'object',
  properties: {
    isBike: {
      type: 'boolean',
      description: 'True if the photo shows a bicycle.',
    },
    colorBrand: {
      type: 'string',
      description:
        'The main color and, if legible, the brand, e.g. "Blue Trek". Empty if no bike.',
    },
    conditions: {
      type: 'array',
      items: { type: 'string', enum: keysOf(CONDITIONS) },
      description: 'Each derelict condition the photo clearly shows.',
    },
    // Structured outputs reject an `enum` under `type: ['string', 'null']`,
    // so a choice that can be null is an `anyOf`.
    chainedTo: {
      anyOf: [{ type: 'string', enum: keysOf(CHAINED_TO) }, { type: 'null' }],
      description: 'What the bike is locked to, or null if not visible.',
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
    'colorBrand',
    'conditions',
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

Derelict conditions. Pick only the conditions the photo clearly shows. The City removes a bike only when two or more apply, so do not guess to reach two.
${describeChoices(CONDITIONS)}

What the bike is chained to:
${describeChoices(CHAINED_TO)}

Bike location relative to the street address:
${describeChoices(BIKE_LOCATIONS)}

Use null for chainedTo or bikeLocation when the photo does not show it. Most photos do not show bikeLocation.

Write the description for a City inspector who must find the bike. State the color and brand, what it is locked to, and the visible damage. Do not invent an address or details you cannot see. Keep it under 400 characters.

If the photo shows no bicycle, set isBike to false, leave colorBrand and description empty, and return no conditions.`;

/**
 * Keep only the values the page can show. A value outside the form's choices
 * becomes empty, and text is cut to 311's limits.
 */
export const sanitizeAnalysis = raw => {
  const pick = (value, list) =>
    list.some(({ key }) => key === value) ? value : null;
  const text = (value, maxLength) =>
    typeof value === 'string' ? value.trim().slice(0, maxLength) : '';

  const conditionKeys = new Set(
    Array.isArray(raw?.conditions) ? raw.conditions : [],
  );

  return {
    isBike: raw?.isBike === true,
    colorBrand: text(raw?.colorBrand, MAX_COLOR_BRAND_LENGTH),
    // Keep 311's order, which also drops repeats.
    conditions: keysOf(CONDITIONS).filter(key => conditionKeys.has(key)),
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
        effort: 'medium',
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
