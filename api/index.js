// Vercel entry point. The whole Express app is one function; `vercel.json`
// rewrites every path here so the auth gate cannot be skipped by asking for a
// static file directly.
import app from '../server.js';

export default app;
