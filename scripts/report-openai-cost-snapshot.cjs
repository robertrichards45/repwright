#!/usr/bin/env node
'use strict';
const path=require('node:path');
const {reportFile}=require('../ai-provider-cost-import');
async function main(){
  const args=process.argv.slice(2),flags=new Map();
  const allowed=['--private-dir','--input','--project-id'];
  for(let i=0;i<args.length;i+=2){
    if(!allowed.includes(args[i])||flags.has(args[i])||!args[i+1]||args[i+1].startsWith('--'))throw Error('Invalid options.');
    flags.set(args[i],args[i+1]);
  }
  if(!flags.has('--private-dir')||!flags.has('--input'))throw Error('Use --private-dir and --input with absolute paths.');
  const report=await reportFile({inputFile:flags.get('--input'),privateDir:flags.get('--private-dir'),
    publicDir:path.resolve(__dirname,'..','public'),projectId:flags.get('--project-id')??null});
  process.stdout.write(JSON.stringify(report,null,2)+'\n');
}
if(require.main===module)main().catch(error=>{process.stderr.write('Cost report not created: '+(error.code?'private file access failed':error.message)+'\n');process.exitCode=1;});
