'use strict';
// Local owner/authorized operator only. No HTTP endpoint or environment-based auto activation.
const {createPrivateCostReport}=require('../ai-cost-report-reader');
const path=require('node:path');
const keys=new Set(['--ledger','--catalog','--private-dir','--from','--through']);
async function main(args){
  const flags={};
  for(let i=0;i<args.length;i+=2){
    const key=args[i],value=args[i+1];
    if(!keys.has(key)||!value||value.startsWith('--')||Object.hasOwn(flags,key))throw Error('Invalid report arguments');
    flags[key]=value;
  }
  if(Object.keys(flags).length!==keys.size)throw Error('All report arguments required');
  const result=await createPrivateCostReport({ledgerFile:flags['--ledger'],catalogFile:flags['--catalog'],privateDir:flags['--private-dir'],publicDir:path.resolve(__dirname,'../public'),from:flags['--from'],through:flags['--through']});
  process.stdout.write(JSON.stringify(result,null,2)+'\n');
}
main(process.argv.slice(2)).catch(()=>{
  // Do not echo file names, ledger contents, rate URLs or unexpected exception details.
  process.stderr.write('Could not create report. Check explicit date range, private file permissions, input formats and size limits. No report was printed.\n');
  process.exitCode=1;
});
