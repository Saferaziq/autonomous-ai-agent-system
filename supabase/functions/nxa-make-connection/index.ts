import { handleMakeConnection } from './handler.mjs';

const url = Deno.env.get('SUPABASE_URL');
const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

Deno.serve(request => handleMakeConnection(request, async (args, isContent) => {
  if (!url || !key) throw new Error('Missing server configuration');
  const operation = isContent ? 'nxa_make_content_worker' : 'nxa_make_connection_test';
  const response = await fetch(new URL('/rest/v1/rpc/' + operation, url), {
    method: 'POST',
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(5000)
  });
  if (!response.ok) throw new Error('Connection test could not be recorded');
  return response.json();
}));
