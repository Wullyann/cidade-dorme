export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path === '/api') {
      try {
        return await api(request, env.DB);
      } catch (error) {
        console.error(error);
        return reject('A estação está temporariamente indisponível.', 503);
      }
    }
    if (request.method === 'GET' && path === '/') {
      return new Response(page, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    }
    if (request.method === 'GET' && path === '/client.js') {
      return new Response(client, { headers: { 'Content-Type': 'text/javascript; charset=utf-8' } });
    }
    return new Response('Página não encontrada.', { status: 404 });
  }
};
