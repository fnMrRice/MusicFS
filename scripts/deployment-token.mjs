import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export function deploymentToken(deployment) {
  const file = join(deployment, 'configs/access-token.txt');
  return (process.env.MUSICFS_ACCESS_TOKEN || readFileSync(existsSync(file) ? file : join(deployment, 'configs/admin-token.txt'), 'utf8')).trim();
}
