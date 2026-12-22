import { pool } from '../src/lib/db.js';
import { createToken } from '../src/modules/auth/service.js';

try {
  const result = await pool.query<{ id: string }>(
    `INSERT INTO users (role, name)
     SELECT 'admin', 'admin' WHERE NOT EXISTS (SELECT 1 FROM users WHERE role = 'admin')
     RETURNING id`,
  );
  const user = result.rows[0] ?? (await pool.query<{ id: string }>("SELECT id FROM users WHERE role = 'admin' ORDER BY created_at LIMIT 1")).rows[0];
  if (!user) throw new Error('Failed to create admin user');
  console.log(await createToken(user.id, 'admin'));
} finally {
  await pool.end();
}
