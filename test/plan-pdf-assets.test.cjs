const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');

test('vendored PDF reader and text worker match the pinned content and stay lazy',()=>{
 const root=path.join(__dirname,'..'), vendor=path.join(root,'vendor','pdf-6.5.438');
 const rows=fs.readFileSync(path.join(vendor,'SHA256SUMS'),'utf8').trim().split(/\r?\n/);
 const files=['pdf.min.mjs','pdf.worker.min.mjs'];
 assert.equal(rows.length,files.length);
 files.forEach((file,i)=>{
  const bytes=fs.readFileSync(path.join(vendor,file));
  assert.equal(rows[i],createHash('sha256').update(bytes).digest('hex')+'  '+file);
 });
 assert.match(fs.readFileSync(path.join(vendor,'LICENSE'),'utf8'),/Apache License/);
 const html=fs.readFileSync(path.join(root,'public','index.html'),'utf8');
 const sw=fs.readFileSync(path.join(root,'public','sw.js'),'utf8');
 assert.doesNotMatch(html+sw,/pdf(?:\.worker)?\.min\.mjs/);
 const dependencies=require('../package.json').dependencies;
 assert.equal(dependencies['pdfjs-dist'],undefined);
});
