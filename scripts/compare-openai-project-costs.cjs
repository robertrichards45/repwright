'use strict';
const path=require('node:path');
const {compareProjectCosts}=require('../openai-cost-comparison');
const {readPrivateSnapshot}=require('../ai-cost-report-reader');

async function main(args){
  const keys=['--reference','--candidate','--private-dir','--project','--reference-from','--reference-through','--candidate-from','--candidate-through'];
  if(args.length!==keys.length*2)throw Error();
  const opts=Object.create(null);
  for(let i=0;i<args.length;i+=2){
    const [k,v]=args.slice(i,i+2);
    if(!keys.includes(k)||Object.hasOwn(opts,k)||!v||v.startsWith('--'))throw Error();
    opts[k]=v;
  }
  const [referencePages,candidatePages]=await Promise.all(['--reference','--candidate'].map(async k=>{
    const raw=await readPrivateSnapshot(opts[k],{privateDir:opts['--private-dir'],publicDir:path.resolve(__dirname,'../public'),maxBytes:8*1024*1024});
    const data=JSON.parse(raw);
    return Array.isArray(data)?data:[data];
  }));
  const r=compareProjectCosts({referencePages,candidatePages,projectId:opts['--project'],
    reference:{from:opts['--reference-from'],through:opts['--reference-through']},
    candidate:{from:opts['--candidate-from'],through:opts['--candidate-through']}});
  process.stdout.write(JSON.stringify(r,null,2)+'\n');
}
main(process.argv.slice(2)).catch(()=>{
  process.stderr.write('Comparison unavailable. Check the private files, selected project, ordered UTC windows, and complete export pages. No billing data was printed.\n');
  process.exitCode=1;
});
