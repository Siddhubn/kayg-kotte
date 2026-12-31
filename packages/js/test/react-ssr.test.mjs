import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import React from 'react';
import {renderToString} from 'react-dom/server';
test('React panel server renders without browser access or adapter callbacks',async()=>{
  await build({entryPoints:['examples/react-next/DraftHandoffPanel.tsx'],bundle:true,platform:'node',format:'esm',packages:'external',outfile:'examples/react-next/dist/Panel.js'});
  const {DraftHandoffPanel}=await import('../../../examples/react-next/dist/Panel.js');
  const adapter={stateId:'draft',schemaVersion:1,allowedPaths:['/text'],capture(){throw Error('unexpected capture');},current(){throw Error('unexpected current');}};
  const html=renderToString(React.createElement(DraftHandoffPanel,{appId:'org.example.notes',adapter}));
  assert.match(html,/Transfer is off/);assert.match(html,/Enable handoff/);
});
