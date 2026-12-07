'use strict';
const path=require('node:path');
const {readPrivateSnapshot}=require('../ai-cost-report-reader');
const {compareVoicePilot}=require('../voice-benchmark-comparison');
async function main(args){
  if(args.length!==4||args[0]!=='--file'||args[2]!=='--private-dir')throw Error();
  const bytes=await readPrivateSnapshot(args[1],{privateDir:args[3],publicDir:path.resolve(__dirname,'../public'),maxBytes:256000});
  const report=compareVoicePilot(JSON.parse(bytes));
  process.stdout.write(JSON.stringify(report,null,2)+'\n');
}
main(process.argv.slice(2)).catch(()=>{
  process.stderr.write('Cannot compare. Provide a private bounded scorecard with one row per case and model lane. No scorecard contents were printed.\n');
  process.exitCode=1;
});
