import { gatewayOrigin, iamOrigin } from './local-iam.mjs';

export const loginUrl = iamOrigin + '/api/v1/auth/login';

// Report browser JavaScript errors separately from Chromium's console echo
// of an expected HTTP absence/denial. Never record raw text or URLs.
export function onboardingDiagnostics(page) {
  const notices=[],network=new Set();
  let warnings=0;
  page.on('console',message=>{
    if(message.type()==='warning')warnings++;
    if(message.type()!=='error')return;
    const status=/^Failed to load resource: the server responded with a status of (403|404)\b/.exec(message.text())?.[1];
    notices.push(status?status+' '+message.location().url:null);
  });
  return {
    expected(response){
      if(response.request().method()==='GET'&&[403,404].includes(response.status()))
        network.add(response.status()+' '+response.url());
    },
    report(){return {consoleErrors:notices.filter(key=>!network.has(key)).length,consoleWarnings:warnings,
      networkNotices:notices.filter(key=>network.has(key)).length};},
  };
}

// Apply the policy before creating any page, including popups and embedded resources.
export function permittedRequest(request, appOrigin) {
  const target = new URL(request.url());
  if (target.username || target.password || target.hostname !== '127.0.0.1') return false;
  const method = request.method();
  if (target.href === loginUrl) return method === 'POST' || method === 'OPTIONS';
  if (/\/auth\/login/i.test(target.pathname)) return false;
  if (target.origin === appOrigin) return ['GET', 'HEAD'].includes(method);
  if (![gatewayOrigin, iamOrigin].includes(target.origin) || !target.pathname.startsWith('/api/v1/')) return false;
  if (method === 'GET' || method === 'OPTIONS') return true;
  // No updates, uploads or other form posts are needed for read-only login checks.
  if (method !== 'POST' || !['/api/v1/auth/token/refresh', '/api/v1/auth/logout'].includes(target.pathname)) return false;
  return !/(password|identifier)/i.test(request.postData() ?? '');
}

export async function localBrowserContext(browser, appOrigin, settings, onBlocked) {
  const context = await browser.newContext({ ...settings, serviceWorkers: 'block' });
  const socketOrigin = appOrigin.replace(/^http:/, 'ws:');
  // Chromium may follow redirects without a second route callback. Restrict
  // fetch/XHR and form targets in the document as well, before the app mounts.
  await context.addInitScript(policy => {
    const install = () => {
      if (!document.head) return;
      observer.disconnect();
      const meta = document.createElement('meta');
      meta.httpEquiv = 'Content-Security-Policy';
      meta.content = policy;
      document.head.prepend(meta);
    };
    const observer = new MutationObserver(install);
    observer.observe(document, { childList: true, subtree: true });
    install();
  }, "connect-src 'self' " + socketOrigin + ' ' + gatewayOrigin + ' ' + iamOrigin
    + "; form-action 'self'; worker-src 'none'; frame-src 'none'");
  await context.routeWebSocket(url => url.origin !== socketOrigin, socket => {
    onBlocked();
    void socket.close();
  });
  await context.route('**/*', async route => {
    const request = route.request();
    if (!permittedRequest(request, appOrigin)) {
      onBlocked();
      return route.abort('blockedbyclient');
    }
    return route.continue();
  });
  return context;
}
