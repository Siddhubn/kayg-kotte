import {build} from 'esbuild';
await build({entryPoints:['examples/vanilla-web/app.ts'],bundle:true,format:'esm',platform:'browser',target:'es2022',outfile:'examples/vanilla-web/dist/app.js',minify:true,legalComments:'inline'});
