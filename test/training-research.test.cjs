const assert = require('node:assert/strict');
const test = require('node:test');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const path = require('node:path');
const {createResearchLookup, publicResearch} = require('../training-research');

const xml = `<?xml version="1.0"?><PubmedArticleSet>
  <PubmedArticle><MedlineCitation><PMID Version="1">12345678</PMID><Article><Journal><JournalIssue><PubDate><Year>2026</Year></PubDate></JournalIssue></Journal><ArticleTitle>Training &amp; recovery</ArticleTitle><Abstract><AbstractText Label="Conclusion">A recent review of <i>recovery</i>.</AbstractText></Abstract></Article></MedlineCitation></PubmedArticle>
  <PubmedArticle><MedlineCitation><PMID>23456789</PMID><Article><ArticleTitle>Withdrawn</ArticleTitle><Abstract><AbstractText>Ignore.</AbstractText></Abstract><PublicationTypeList><PublicationType UI="x">Retracted Publication</PublicationType></PublicationTypeList></Article></MedlineCitation></PubmedArticle>
</PubmedArticleSet>`;

test('research lookup refreshes recent reviews, deduplicates requests and exposes links without abstracts', async () => {
  let time = Date.parse('2026-12-06T00:00:00Z');
  const calls = [];
  const research = createResearchLookup({now:()=>time, fetcher:async url => {
    calls.push(url);
    return url.pathname.endsWith('esearch.fcgi') ? new Response(JSON.stringify({esearchresult:{idlist:['12345678','23456789','41843416']}})) : new Response(xml);
  }});
  const [a,b] = await Promise.all([research('powerlifting'),research('strength')]);
  assert.equal(a,b);
  assert.equal(calls.length,2);
  assert.match(calls[0].searchParams.get('term'), /powerlifting\[Title\/Abstract\].*systematic review/i);
  assert.match(calls[0].searchParams.get('term'), /training volume.*NOT \(creatine\[Title\]/i);
  assert.equal(a.status,'updated');
  assert.ok(a.sources.some(s => s.title === 'Training & recovery' && s.year === '2026' && s.summary.includes('recovery')));
  assert.ok(!a.sources.some(s => s.id === '23456789'));
  assert.equal(publicResearch(a).sources.at(-1).summary,undefined);
  assert.equal(await research('powerlifting'),a);
  time += 86_400_001;
  assert.notEqual(await research('powerlifting'),a);
  assert.equal(calls.length,4);
});

test('a PubMed outage uses the last successful evidence or established references', async () => {
  let time = Date.parse('2026-12-06T00:00:00Z'), outage = false;
  const research = createResearchLookup({now:()=>time,fetcher:async url=>{
    if (outage) throw new Error('Unavailable');
    assert.doesNotMatch(url.href,/private-user-info/);
    return new Response(JSON.stringify({esearchresult:{idlist:[]}}));
  }});
  const good = await research('private-user-info');
  time += 86_400_001;
  outage = true;
  const cached = await research('general');
  assert.equal(cached.status,'cached');
  assert.equal(cached.checkedAt,good.checkedAt);
  const fallback = await research('bodybuilding');
  assert.equal(fallback.status,'baseline');
  assert.ok(fallback.sources.some(s=>s.id === '41843416'));
});


test('conditioning retrieves endurance-specific evidence and uses a separate cache', async () => {
  const calls = [];
  const research = createResearchLookup({fetcher:async url=>{
    calls.push(url.searchParams.get('term'));
    return new Response(JSON.stringify({esearchresult:{idlist:[]}}));
  }});
  const endurance = await research('conditioning');
  assert.match(calls[0], /aerobic training.*endurance training.*intervals/);
  assert.doesNotMatch(calls[0], /powerlifting/);
  assert.equal(await research('cycling'),endurance);
  await research('strength');
  assert.equal(calls.length,2);
  assert.match(calls[1], /resistance training/);
});

test('the live training-plan route keeps discovered articles out of prescription input', {timeout:9000}, async () => {
  const discoveryTitle = 'Only a discovery fixture';
  const discoverySummary = 'This result is waiting for independent review';
  const fixtureXml = `<PubmedArticle><PMID>12345678</PMID><ArticleTitle>${discoveryTitle}</ArticleTitle>
    <AbstractText>${discoverySummary}</AbstractText></PubmedArticle>`;
  const mock = `
    const http = require('node:http');
    const listen = http.Server.prototype.listen;
    http.Server.prototype.listen = function (...args) {
      this.once('listening', () => process.send(this.address().port));
      return listen.apply(this,args);
    };
    global.fetch = async (input, init) => {
      const url = new URL(input);
      if (url.hostname === 'eutils.ncbi.nlm.nih.gov') {
        return url.pathname.endsWith('esearch.fcgi')
          ? Response.json({esearchresult:{idlist:['12345678']}})
          : new Response(${JSON.stringify(fixtureXml)});
      }
      if (url.hostname === 'api.openai.com') {
        const observed = JSON.parse(init.body).input[0].content;
        return Response.json({status:'completed',output:[{type:'message',content:[
          {type:'output_text',text:JSON.stringify({observed})}
        ]}]});
      }
      throw new Error('Fixture blocks all other network traffic');
    };
    require('./server.js');
  `;
  const child = spawn(process.execPath,['-e',mock],{
    cwd:path.join(__dirname,'..'),
    env:{...process.env,PORT:'0',OPENAI_API_KEY:'fixture-key',APP_PASSCODE:'local-fixture',RW_USAGE_LEDGER_FILE:'',
      RW_AI_PAUSED:'',RW_AI_MAX_CONCURRENT:'',RW_AI_DAILY_REQUEST_LIMIT:''},
    stdio:['ignore','ignore','ignore','ipc']
  });
  try {
    const [port] = await once(child,'message',{signal:AbortSignal.timeout(4000)});
    const res = await fetch(`http://127.0.0.1:${port}/api/ai`,{
      method:'POST', headers:{'Content-Type':'application/json','x-rw-pass':'local-fixture','x-rw-provider':'openai'},
      body:JSON.stringify({task:'trainingPlan',goal:'strength',prompt:'Use exercise A'}), signal:AbortSignal.timeout(4000)
    });
    assert.equal(res.status,200);
    const data = await res.json();
    assert.match(data.json.observed,/41843416/);
    assert.doesNotMatch(data.json.observed,/Only a discovery fixture|waiting for independent review|12345678/);
    assert.ok(data.research.sources.some(source=>source.title===discoveryTitle));
  } finally {
    child.kill();
  }
});
