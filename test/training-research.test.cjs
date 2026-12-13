const assert = require('node:assert/strict');
const test = require('node:test');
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
