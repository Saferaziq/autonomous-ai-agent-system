// Fixture programs may install their own in-memory fetch mocks.
// Unexpected network calls must fail closed instead of reaching any provider.
import net from 'node:net';
import { syncBuiltinESMExports } from 'node:module';
const deny=()=>{ throw Error('UJANG_FIXTURE_NETWORK_DISABLED'); };
globalThis.fetch=async()=>deny();
net.connect=deny;
net.createConnection=deny;
net.Socket.prototype.connect=deny;
syncBuiltinESMExports();
