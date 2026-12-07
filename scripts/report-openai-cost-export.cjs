'use strict';
const fs=require('node:fs/promises'),path=require('node:path');
const {readPrivateSnapshot}=require('../ai-cost-report-reader');
const {summarizeCostExport}=require('../openai-cost-export');
async function main(args){
  const keys=['--file','--private-dir','--from','--through','--project'];
  if(args.length!==keys.length*2)throw Error();
  const options={};
  for(let i=0;i<args.length;i+=2){
    const [name,val]=args.slice(i,i+2);
    if(!keys.includes(name)||Object.hasOwn(options,name)||!val||val.startsWith('--'))throw Error();
    options[name]=val;
  }
  const raw=await readPrivateSnapshot(options['--file'],{privateDir:options['--private-dir'],
    publicDir:path.resolve(__dirname,'../public'),maxBytes:8*1024*1024});
  const data=JSON.parse(raw);
  const response=summarizeCostExport(Array.isArray(data)?data:[data],{
    from:options['--from'],through:options['--through'],projectId:options['--project']});
  process.stdout.write(JSON.stringify(response,null,2)+'\n');
}
main(process.argv.slice(2)).catch(()=>{
  process.stderr.write('Cost export report unavailable. Check the private input, UTC range, currency, project ID and complete pages. No billing data was printed.\n');
  process.exitCode=1;
});
