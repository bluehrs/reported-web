import multer from 'multer';
import { rateLimit } from 'express-rate-limit';
import { detectFromBuffer } from 'mime-bytes/file-type-detector';
import { isImage } from '../isImage.js';
import { MAX_PHOTO_BYTES } from './constants.js';

const httpError = (status, message) => {
  const error = new Error(message);
  Object.defineProperty(error, 'message', { enumerable: true, value: message });
  error.status = status;
  return error;
};

const notFound = res => res.status(404).json({ error: 'Not found' });

/**
 * Install the /api/abandoned-bikes routes on an Express app.
 *
 * Everything is injected so the handlers can be tested against a bare app:
 * `authenticateRequest` is the session adapter, `analyze` turns a photo
 * buffer into form fields, and `handlePromiseRejection` is the server's error
 * responder. With `requireLogin` false, the route analyzes a photo without a
 * session, and the rate limit is the only bound on the cost.
 */
export default function installAbandonedBikesApi(
  app,
  {
    enabled,
    requireLogin = true,
    analyze,
    authenticateRequest,
    handlePromiseRejection,
  },
) {
  // Each analysis is a paid Claude call. This limit stops one client from
  // running up the bill.
  const analyzeLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 10,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
  });

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_PHOTO_BYTES, files: 1 },
  }).single('photo');

  app.post('/api/abandoned-bikes/analyze', analyzeLimiter, (req, res) => {
    if (!enabled) {
      notFound(res);
      return;
    }
    upload(req, res, async uploadError => {
      try {
        if (uploadError) {
          throw httpError(
            uploadError.code === 'LIMIT_FILE_SIZE' ? 413 : 400,
            uploadError.code === 'LIMIT_FILE_SIZE'
              ? 'The photo must be under 20 MB.'
              : 'The photo upload failed.',
          );
        }

        const user = requireLogin
          ? (await authenticateRequest(req, res)()).user
          : null;

        const buffer = req.file?.buffer;
        if (!buffer || buffer.length === 0) {
          throw httpError(400, 'Add a photo of the bike.');
        }
        // The browser-declared type can lie, so check the bytes themselves.
        const detected = await detectFromBuffer(buffer.subarray(0, 4096));
        if (!detected || !isImage({ ext: detected.name })) {
          throw httpError(400, 'Only image files can be analyzed.');
        }

        const fields = await analyze({ buffer });
        console.info('[abandoned-bikes] photo analyzed', {
          userId: user?.id ?? null,
          isBike: fields.isBike,
          conditions: fields.conditions.length,
        });
        res.json(fields);
      } catch (error) {
        handlePromiseRejection(res)(error);
      }
    });
  });
}
