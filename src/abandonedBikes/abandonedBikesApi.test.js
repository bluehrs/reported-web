/**
 * @jest-environment node
 */
import express from 'express';
import installAbandonedBikesApi from './abandonedBikesApi.js';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lK3Q6wAAAABJRU5ErkJggg==',
  'base64',
);

const FIELDS = {
  isBike: true,
  colorBrand: 'Red',
  conditions: ['damaged', 'rusted'],
  chainedTo: 'city_rack',
  bikeLocation: null,
  description: 'Red bike on a City Rack.',
};

const handlePromiseRejection = res => error => {
  res.status(error.status || 500).json({ error: { message: error.message } });
};

const unauthorized = () => async () => {
  const error = new Error('Not logged in');
  error.status = 401;
  throw error;
};

const servers = [];

const startApp = async ({
  enabled = true,
  requireLogin,
  analyze = jest.fn(async () => FIELDS),
  auth = () => async () => ({ user: { id: 'u1' } }),
} = {}) => {
  const app = express();
  installAbandonedBikesApi(app, {
    enabled,
    requireLogin,
    analyze,
    authenticateRequest: auth,
    handlePromiseRejection,
  });
  const server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  servers.push(server);
  const { port } = server.address();
  return { base: `http://127.0.0.1:${port}`, analyze };
};

const postPhoto = (base, bytes) => {
  const form = new FormData();
  if (bytes) {
    form.append('photo', new Blob([bytes]), 'bike.png');
  }
  return fetch(`${base}/api/abandoned-bikes/analyze`, {
    method: 'POST',
    body: form,
  });
};

beforeEach(() => {
  jest.spyOn(console, 'info').mockImplementation(() => {});
});

afterEach(async () => {
  console.info.mockRestore();
  await Promise.all(
    servers.splice(0).map(
      server =>
        new Promise(resolve => {
          server.close(resolve);
        }),
    ),
  );
});

describe('POST /api/abandoned-bikes/analyze', () => {
  it('returns the fields read from an image', async () => {
    const { base, analyze } = await startApp();
    const response = await postPhoto(base, PNG);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(FIELDS);
    expect(analyze).toHaveBeenCalledWith({ buffer: PNG });
  });

  it('answers 404 when the feature is off', async () => {
    const { base, analyze } = await startApp({ enabled: false });
    expect((await postPhoto(base, PNG)).status).toBe(404);
    expect(analyze).not.toHaveBeenCalled();
  });

  it('answers 401 without a session, before any analysis', async () => {
    const { base, analyze } = await startApp({ auth: unauthorized });
    expect((await postPhoto(base, PNG)).status).toBe(401);
    expect(analyze).not.toHaveBeenCalled();
  });

  it('analyzes without a session when the login is not required', async () => {
    const auth = jest.fn(unauthorized);
    const { base, analyze } = await startApp({ requireLogin: false, auth });
    const response = await postPhoto(base, PNG);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(FIELDS);
    expect(analyze).toHaveBeenCalledTimes(1);
    expect(auth).not.toHaveBeenCalled();
  });

  it('answers 400 for a missing photo', async () => {
    const { base, analyze } = await startApp();
    expect((await postPhoto(base, null)).status).toBe(400);
    expect(analyze).not.toHaveBeenCalled();
  });

  it('answers 400 for bytes that are not an image', async () => {
    const { base, analyze } = await startApp();
    const response = await postPhoto(base, Buffer.from('not an image'));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: { message: 'Only image files can be analyzed.' },
    });
    expect(analyze).not.toHaveBeenCalled();
  });
});
