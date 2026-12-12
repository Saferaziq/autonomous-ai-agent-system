export function normalizeProviderError(provider, status, data) {
  const safeText = (value, max = 240) => String(value ?? '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, max);
  const out = { provider: safeText(provider, 40), http_status: Number(status) || 0 };
  if (provider === 'Cloudflare') {
    const errors = Array.isArray(data?.errors) ? data.errors.slice(0, 5) : [];
    out.errors = errors.map(item => ({
      code: item?.code == null ? undefined : safeText(item.code, 40),
      message: safeText(item?.message || 'Unknown Cloudflare API error')
    }));
    if (!out.errors.length) out.errors = [{ message: safeText(data?.message || data?.error || 'Cloudflare returned a non-success response') }];
    if (Array.isArray(data?.messages) && data.messages.length) {
      out.messages = data.messages.slice(0, 3).map(item => safeText(item?.message || item));
    }
  } else if (provider === 'Supabase Management API') {
    out.code = data?.code == null ? undefined : safeText(data.code, 60);
    out.message = safeText(data?.message || data?.error_description || data?.error || 'Supabase Management API request failed');
    out.details = data?.details == null ? undefined : safeText(data.details, 240);
    out.hint = data?.hint == null ? undefined : safeText(data.hint, 240);
  }
  return out;
}
