const DAY = 86_400_000;
const baseline = Object.freeze([
  {id:'41843416', title:'ACSM position stand on resistance training prescription for healthy adults', year:'2026',
    summary:'Strength, hypertrophy and power benefit from resistance training. Use goal-specific volume, loading, effort and frequency, with progression that fits the individual.'},
  {id:'40028215', title:'Sex differences in muscle growth after resistance training', year:'2025',
    summary:'This systematic review found similar relative hypertrophy potential in males and females, with limited evidence for some highly trained populations.'},
  {id:'37033884', title:'Menstrual cycle phase and resistance training outcomes', year:'2023',
    summary:'The umbrella review found inconsistent, methodologically limited evidence for cycle-phase programming. Individual symptoms or preferences can inform adjustments.'},
].map(Object.freeze));
const goalTerms = {
  strength:'(powerlifting[Title/Abstract] OR strength[Title/Abstract] OR periodization[Title/Abstract] OR taper[Title/Abstract])',
  growth:'(bodybuilding[Title/Abstract] OR hypertrophy[Title/Abstract] OR "muscle growth"[Title/Abstract])',
  general:'(prescription[Title/Abstract] OR strength[Title/Abstract] OR hypertrophy[Title/Abstract] OR progression[Title/Abstract])',
};
const enduranceTerms = '("aerobic training"[Title/Abstract] OR "endurance training"[Title/Abstract] OR running[Title/Abstract] OR cycling[Title/Abstract] OR swimming[Title/Abstract]) AND ("training intensity"[Title/Abstract] OR "training volume"[Title/Abstract] OR intervals[Title/Abstract] OR progression[Title/Abstract] OR taper[Title/Abstract] OR "concurrent training"[Title/Abstract])';
const programmingTerms = '(powerlifting[Title] OR bodybuilding[Title] OR periodization[Title] OR taper*[Title] OR "training volume"[Title] OR "training frequency"[Title] OR "training load"[Title] OR "resistance training prescription"[Title] OR "resistance exercise prescription"[Title] OR "training to failure"[Title] OR "repetitions in reserve"[Title] OR "proximity to failure"[Title] OR "rest interval"[Title] OR "range of motion"[Title] OR "velocity-based"[Title] OR "cluster sets"[Title] OR "exercise order"[Title])';
const offTopic = '(creatine[Title] OR supplement*[Title] OR "protein intake"[Title] OR rehabilitation[Title] OR disease[Title] OR patients[Title])';
const baseURL = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/';
const groupFor = goal => ['strength','powerlifting'].includes(goal) ? 'strength' : ['muscle','bodybuilding'].includes(goal) ? 'growth' : ['conditioning','endurance','running','cycling','swimming'].includes(goal) ? 'endurance' : 'general';
const text = xml => String(xml ?? '').replace(/<[^>]*>/g,' ').replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi, entity => {
  const fixed = {'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'"};
  const code = entity.startsWith('&#x') ? parseInt(entity.slice(3),16) : parseInt(entity.slice(2),10);
  return fixed[entity] ?? (Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ');
}).replace(/\s+/g,' ').trim();
function parseArticles(xml) {
  return [...xml.matchAll(/<PubmedArticle>\s*([\s\S]*?)<\/PubmedArticle>/g)].flatMap(([,article]) => {
    const id = article.match(/<PMID[^>]*>(\d+)<\/PMID>/)?.[1];
    const title = text(article.match(/<ArticleTitle>([\s\S]*?)<\/ArticleTitle>/)?.[1]);
    const summary = [...article.matchAll(/<AbstractText\b[^>]*>([\s\S]*?)<\/AbstractText>/g)].map(m => text(m[1])).filter(Boolean).join(' ');
    const year = article.match(/<PubDate>[\s\S]*?\b(20\d{2})\b[\s\S]*?<\/PubDate>/)?.[1] || '';
    if (!id || !title || !summary || /<PublicationType[^>]*>(?:Retracted Publication|Retraction of Publication|Published Erratum)<\/PublicationType>/i.test(article)) return [];
    const publicationTypes = [...article.matchAll(/<PublicationType\b[^>]*>([^<]+)<\/PublicationType>/g)].map(m=>m[1]);
    const level = publicationTypes.some(type=>/Systematic Review|Meta-Analysis|Practice Guideline/i.test(type)) || /systematic review|meta-analysis/i.test(title) ? 'review' : 'study';
    return [{id,title:title.slice(0,320),year,summary:summary.slice(0,2400),level}];
  });
}
function createResearchLookup({fetcher = fetch, now = Date.now} = {}) {
  const cache = new Map();
  async function get(path, parameters) {
    const url = new URL(path,baseURL);
    url.search = new URLSearchParams({db:'pubmed',tool:'repwright',...parameters});
    const response = await fetcher(url, {signal:AbortSignal.timeout(3500)});
    if (!response.ok) throw new Error(`PubMed returned ${response.status}`);
    return response;
  }
  return async goal => {
    const group = groupFor(goal);
    const previous = cache.get(group);
    if (previous?.flight) return previous.flight;
    if (previous?.expires > now()) return previous.value;
    const flight = (async () => {
      let value, ttl = DAY;
      try {
        const from = new Date(now() - 730 * DAY).toISOString().slice(0,10).replaceAll('-','/');
        const topic = group === "endurance" ? enduranceTerms : `("resistance training"[Title/Abstract] OR "strength training"[Title/Abstract] OR powerlifting[Title/Abstract]) AND ${goalTerms[group]} AND ${programmingTerms}`;
        const term = `${topic} AND (systematic review[pt] OR meta-analysis[pt] OR practice guideline[pt] OR randomized controlled trial[pt] OR "systematic review"[Title] OR randomized[Title]) AND ${from}:3000/12/31[dp] NOT (animals[mh] NOT humans[mh]) NOT ${offTopic}`;
        const search = await (await get('esearch.fcgi',{retmode:'json',retmax:'14',sort:'pub date',term})).json();
        if (search.error || !Array.isArray(search.esearchresult?.idlist)) throw new Error('No PubMed search result');
        const ids = search.esearchresult.idlist.filter(id => typeof id === 'string' && /^\d+$/.test(id) && !baseline.some(s => s.id === id));
        const candidates = ids.length ? parseArticles(await (await get('efetch.fcgi',{retmode:'xml',id:ids.join(',')})).text()).filter(article=>ids.includes(article.id)) : [];
        const reviews = candidates.filter(article=>article.level === 'review');
        const studies = candidates.filter(article=>article.level === 'study');
        const recent = [...reviews.slice(0,3),...studies.slice(0,Math.max(1,4-reviews.length))];
        value = {status:'updated', checkedAt:new Date(now()).toISOString(), sources:[...baseline,...recent]};
      } catch {
        const old = previous?.value;
        value = old?.checkedAt ? {...old,status:'cached'} : {status:'baseline', checkedAt:null, sources:baseline};
        ttl = DAY / 24;
      }
      cache.set(group,{value,expires:now()+ttl});
      return value;
    })();
    cache.set(group,{flight});
    return flight;
  };
}
const publicResearch = ({status,checkedAt,sources}) => ({status,checkedAt,sources:sources.map(({id,title,year}) => ({id,title,year}))});
module.exports = {createResearchLookup, publicResearch, programmingEvidence:baseline};
