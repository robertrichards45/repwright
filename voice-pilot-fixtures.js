'use strict';
// Fixed, synthetic samples for the owner-only pilot. No media upload or arbitrary file path.
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {gunzipSync}=require('node:zlib');
const {createHash}=require('node:crypto');
const MAX_FIXTURE_PCM_BYTES=24000*2*5;
const fixtures=Object.freeze({
  'rest-question':'066942f60e938ca901708f9801ac709dc2d894d062491ddc4682127de8610af2',
  'sharp-pain':'8c55aea191f55bd44aacdf922d7ca2fb7a91628f7f2835a1fa011ab2856f73df',
});
function pilotFixture(id){
  if(typeof id!=='string'||!Object.hasOwn(fixtures,id))return null;
  const zipped=readFileSync(join(__dirname,'test','fixtures','voice-pilot',id+'.pcm.gz'));
  if(zipped.length>MAX_FIXTURE_PCM_BYTES)throw Error('Pilot audio unavailable.');
  const pcm=gunzipSync(zipped,{maxOutputLength:MAX_FIXTURE_PCM_BYTES});
  if(pcm.length<4800||pcm.length%2||createHash('sha256').update(pcm).digest('hex')!==fixtures[id])
    throw Error('Pilot audio unavailable.');
  return pcm;
}
module.exports={pilotFixture,MAX_FIXTURE_PCM_BYTES};
