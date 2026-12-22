import { Hono } from 'hono';
import app from './app.js';

const entrypoint = new Hono();
entrypoint.route('/', app);

export default entrypoint;
