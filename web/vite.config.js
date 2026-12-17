import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// 애드블스 그룹웨어 화면(SPA). 주소는 /groupware/* 이고, 빌드 결과(dist)를 Worker 가 그대로 내보낸다.
function useGroupwareFallback(middlewares) {
  middlewares.use((request, _response, next) => {
    const [pathname, query = ''] = (request.url || '').split('?');
    const isGroupwareRoute = pathname === '/groupware' || pathname === '/groupware/'
      || (pathname.startsWith('/groupware/') && !pathname.split('/').at(-1).includes('.'));
    if (isGroupwareRoute) request.url = `/groupware/index.html${query ? `?${query}` : ''}`;
    next();
  });
}

export default defineConfig({
  plugins: [{ name: 'groupware-spa-fallback', configureServer(s) { useGroupwareFallback(s.middlewares); }, configurePreviewServer(s) { useGroupwareFallback(s.middlewares); } }, react()],
  publicDir: 'static',
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    cssTarget: ['chrome87', 'edge88', 'firefox78', 'safari14'],
    rollupOptions: { input: { groupware: fileURLToPath(new URL('groupware/index.html', import.meta.url)) } },
  },
  server: { proxy: { '/api': 'http://127.0.0.1:8787' } },
});
