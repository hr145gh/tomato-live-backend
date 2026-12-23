import { createHmac } from 'node:crypto';
import 'dotenv/config';

const secret = process.env.WEBHOOK_SECRET;
const rawBody = process.argv[2];
const timestamp = process.argv[3] ?? String(Math.floor(Date.now() / 1000));
if (!secret || rawBody === undefined || !/^\d+$/.test(timestamp)) process.exit(1);
const signature = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
console.log(`t=${timestamp},v1=${signature}`);
