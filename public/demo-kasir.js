(() => {
  'use strict';
  const params = new URLSearchParams(location.search);
  const sources = new Set(['website','instagram','tiktok','telegram','email']);
  const source = (params.get('utm_source') || '').toLowerCase();
  const channel = sources.has(source) ? source : 'direct';
  const campaignMedium = new Set(['social','email','referral','organic','cpc']);
  const campaign = params.get('utm_campaign') === 'nxa_kasir_demo' ? 'nxa_kasir_demo' : '';
  const medium = campaignMedium.has(params.get('utm_medium')) ? params.get('utm_medium') : '';
  const start = document.getElementById('start');
  const choice = document.getElementById('analytics-choice');
  const allow = document.getElementById('analytics-allow');
  const analyticsStatus = document.getElementById('analytics-status');
  const template = document.getElementById('demo-form');
  let analyticsStarted = false;
  let formOpened = false;
  const landingPath = '/demo-kasir';
  const demoMode = params.get('demo') === '1';

  allow.addEventListener('click',() => {
    if (demoMode || formOpened || analyticsStarted) return;
    const cleanLocation = new URL(landingPath, location.origin);
    if (sources.has(source)) cleanLocation.searchParams.set('utm_source',source);
    if (medium) cleanLocation.searchParams.set('utm_medium',medium);
    if (campaign) cleanLocation.searchParams.set('utm_campaign',campaign);
    // No arbitrary query parameters, fragment, or form fields are visible to the tag.
    history.replaceState(history.state,'',cleanLocation.href);
    analyticsStarted = true;
    allow.disabled = true;
    const adsDenied = {ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied'};
    const measurementId = 'G-J1E5VPCHFX';
    window.dataLayer = window.dataLayer || [];
    function gtag(){window.dataLayer.push(arguments);}
    gtag('consent','default',{...adsDenied,analytics_storage:'denied'});
    gtag('consent','update',{...adsDenied,analytics_storage:'granted'});
    gtag('js',new Date());
    const safeFields = {page_location:cleanLocation.href,page_referrer:'',ignore_referrer:true};
    gtag('config',measurementId,{...safeFields,send_page_view:false,
      allow_google_signals:false,allow_ad_personalization_signals:false,allow_enhanced_conversions:false});
    gtag('event','page_view',{...safeFields,send_to:measurementId});
    const tag = document.createElement('script');
    tag.async = true;
    tag.referrerPolicy = 'no-referrer';
    tag.src = 'https://www.googletagmanager.com/gtag/js?id='+measurementId;
    tag.onload = () => { analyticsStatus.textContent = 'Statistik kunjungan diaktifkan.'; };
    tag.onerror = () => { analyticsStatus.textContent = 'Tag statistik tidak dapat dimuat. Formulir demo tetap tersedia.'; };
    document.head.appendChild(tag);
  });

  const visit_id = crypto.randomUUID();
  const status = document.getElementById('status');
  const post = body => fetch('/api/demo-kasir',{
    method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({visit_id,channel,...body}),signal:AbortSignal.timeout(9000)
  });

  function openForm(){
    if (formOpened) return;
    if (analyticsStarted) {
      // Use a fresh, untracked document before inserting personal-data fields.
      const formUrl = new URL(landingPath,location.origin);
      formUrl.searchParams.set('demo','1');
      if(sources.has(source))formUrl.searchParams.set('utm_source',source);
      location.assign(formUrl.href);
      return;
    }
    formOpened = true;
    choice.hidden = true;
    start.hidden = true;
    template.before(template.content.cloneNode(true));
    const form = document.getElementById('demo');
    const send = document.getElementById('send');
    form.hidden = false;
    document.getElementById('business').focus();
    // Submitting the request also records the click if this call fails.
    post({action:'click'}).catch(() => {});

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

  }
  start.addEventListener('click',openForm);
  if(demoMode)openForm();
})();
