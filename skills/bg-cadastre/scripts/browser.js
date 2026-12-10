// Fallback when the shell cannot reach kais.cadastre.bg: evaluate this in a browser
// tab that is on https://kais.cadastre.bg/bg/Map/Index, then call kais.search / kais.get.
window.kais = (() => {
  const H = { 'X-Requested-With': 'XMLHttpRequest' };
  const P = () => ({ ...H, 'Content-Type': 'application/x-www-form-urlencoded',
    'X-CSRF-TOKEN': document.querySelector('input[name^=__RequestVerificationToken]').value });
  const search = async (kw, page = 1, size = 20) => {
    await (await fetch('/bg/Map/FastSearch?' + new URLSearchParams({ KeyWords: kw, LimitSearchExtent: false, LimitResultCount: true }), { headers: H })).text();
    return (await fetch('/bg/Map/ReadFoundObjects', { method: 'POST', headers: P(), body: `sort=&page=${page}&pageSize=${size}&group=&filter=` })).json();
  };
  const get = async (id) => {
    const item = (await search(id)).Data.find((d) => d.Number === id);
    if (!item) return null;
    const qs = new URLSearchParams(Object.entries(item).filter(([, v]) => v !== null && typeof v !== 'object'));
    const info = new DOMParser().parseFromString(await (await fetch('/bg/Map/GetObjectInfo?' + qs, { headers: H })).text(), 'text/html').body.textContent.replace(/\s+/g, ' ').trim();
    const geo = await (await fetch('/bg/Map/GetGeometry', { method: 'POST', headers: P(), body: qs })).json();
    return { id, type: item.Type, info, rings: geo.find((g) => g.Geometry?.rings)?.Geometry.rings };
  };
  return { search, get };
})();
