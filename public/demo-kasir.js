(() => {
  'use strict';
  const params = new URLSearchParams(location.search);
  const sources = new Set(['website','instagram','tiktok','telegram','email']);
  const source = (params.get('utm_source') || '').toLowerCase();
  const channel = sources.has(source) ? source : 'direct';
  const visit_id = crypto.randomUUID();
  const start = document.getElementById('start');
  const form = document.getElementById('demo');
  const send = document.getElementById('send');
  const status = document.getElementById('status');
  const post = body => fetch('/api/demo-kasir',{
    method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({visit_id,channel,...body}),signal:AbortSignal.timeout(9000)
  });

  start.addEventListener('click',() => {
    start.hidden = true;
    form.hidden = false;
    document.getElementById('business').focus();
    // Submitting the request also records the click if this call fails.
    post({action:'click'}).catch(() => {});
  });

  form.addEventListener('submit',async event => {
    event.preventDefault();
    if (send.disabled || !form.reportValidity()) return;
    const values = new FormData(form);
    send.disabled = true;
    status.textContent = 'Mengirim permintaan…';
    try {
      const response = await post({
        action:'request',business:values.get('business'),email:values.get('email'),consent:values.get('consent')==='on'
      });
      const result = await response.json();
      if (response.status !== 202 || result.status !== 'ACCEPTED') throw Error(result.status);
      form.reset();
      form.hidden = true;
      status.textContent = 'Permintaan demo diterima. Tim NexaFlow akan menghubungi lo melalui email yang diisi.';
    } catch {
      status.textContent = 'Permintaan belum dapat dikirim. Coba lagi sebentar lagi.';
    } finally {
      send.disabled = false;
    }
  });
})();
