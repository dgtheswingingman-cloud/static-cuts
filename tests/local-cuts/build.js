const esbuild = require(process.env.ESBUILD || 'esbuild');
esbuild.build({
  entryPoints: [__dirname + '/entry.tsx'], bundle: true, outfile: __dirname + '/app.js', format: 'iife',
  jsx: 'automatic', loader: { '.css': 'empty' }, logLevel: 'error',
  nodePaths: [process.env.NODE_MODULES || __dirname + '/../../node_modules'],
  tsconfig: __dirname + '/../../tsconfig.json',
  alias: { 'next/link': __dirname + '/shims/link.tsx', '@supabase/supabase-js': __dirname + '/shims/supabase.ts' },
  define: {
    'process.env.NEXT_PUBLIC_SUPABASE_URL': '"http://localhost:5555"',
    'process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY': '"test-anon"',
    'process.env.NODE_ENV': '"development"',
  },
}).then(() => console.log('built')).catch((e) => { console.error(e.message); process.exit(1); });
