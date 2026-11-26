type Plot = {
  title:string; expression:string; xMin:number; xMax:number; yMin:number; yMax:number; xLabel:string; yLabel:string;
};

const functions = new Set('sin cos tan asin acos atan sqrt abs exp log ln floor ceil'.split(' '));
const variable = /^[a-xz]$/;
const number = /^(?:\d+\.?\d*|\.\d+)$/;
const equation = /^\s*(?:y|[a-wz]\s*\(\s*x\s*\))\s*=\s*/i;

function mathSource(text: string): string {
  const cleaned = text
    .replace(/\\(?:left|right)\b|\\(?:,|!|;|:| )/g,'')
    .replaceAll('π','pi').replace(/[×·]/g,'*').replaceAll('−','-')
    .replace(/\\(?:cdot|times)\b/g,'*')
    .replace(/\\(?:pi|sin|cos|tan|arcsin|arccos|arctan|ln|log|exp)\b/g,command=>' '+command.slice(1).replace(/^arc/,'a')+' ')
    .replace(/\b(sin|cos|tan|asin|acos|atan|ln|log|exp)\s+([a-xz]|\d+(?:\.\d+)?)(?![a-z\d.]|\s*\^)/g,'$1($2)');
  const groupStart = (offset:number) => {
    while (/\s/.test(cleaned[offset] || '')) offset++;
    return offset;
  };
  const group = (start:number) => {
    let depth = 1;
    for (let i=start+1;i<cleaned.length;i++) {
      if (cleaned[i]==='{') depth++;
      if (cleaned[i]==='}' && --depth===0) return i;
    }
    return -1;
  };
  let result = '';
  for (let i=0;i<cleaned.length;i++) {
    if (cleaned[i]!=='\\') {
      result += cleaned[i]==='{' ? '(' : cleaned[i]==='}' ? ')' : cleaned[i];
      continue;
    }
    const command = cleaned.slice(i).match(/^\\(dfrac|tfrac|frac|sqrt)\b/)?.[1];
    if (!command) return '';
    const first = groupStart(i+command.length+1);
    if (cleaned[first]!=='{') return '';
    const end = group(first);
    if (end<0) return '';
    const argument = mathSource(cleaned.slice(first+1,end));
    if (!argument) return '';
    i = end;
    if (command==='sqrt') {
      result += ' sqrt('+argument+') ';
      continue;
    }
    const second = groupStart(end+1);
    if (cleaned[second]!=='{') return '';
    const last = group(second);
    if (last<0) return '';
    const denominator = mathSource(cleaned.slice(second+1,last));
    if (!denominator) return '';
    result += '(('+argument+')/('+denominator+'))';
    i = last;
  }
  return result;
}

export function normalizePlotExpression(input: unknown) {
  if (typeof input!=='string'||input.length>200) return '';
  const expression = mathSource(input.trim().toLowerCase().replace(equation,''));
  const parts = expression.match(/[a-z]+|(?:\d+\.?\d*|\.\d+)|[+\-*/^()]/g) || [];
  if (!parts.length || parts.join('')!==expression.replace(/\s/g,'')) return '';
  const tokens = parts.flatMap(token => /^[a-xz]{2}$/.test(token)&&token!=='pi' ? [...token] : [token]);
  const parameters = new Set(tokens.filter(token=>variable.test(token) && token!=='x' && token!=='e'));
  if (parameters.size>6) return '';
  const atom = (token:string) => number.test(token)||variable.test(token)||token==='pi';
  const complete = (token:string) => token===')'||atom(token);
  let depth=0;
  let prior='';
  let result='';
  for (const token of tokens) {
    const fn=functions.has(token);
    if (!atom(token)&&!fn&&!/^[()+\-*/^]$/.test(token)) return '';
    if (functions.has(prior)&&token!=='(') return '';
    if (complete(prior)&&(atom(token)||token==='('||fn)) {
      if (number.test(prior)&&number.test(token)) return '';
      result+='*';
    }
    if (token==='(') depth++;
    if (token===')'&&(--depth<0||!complete(prior))) return '';
    if (/^[*/^]$/.test(token)&&!complete(prior)) return '';
    result+=token;
    prior=token;
  }
  return !depth&&complete(prior)&&result.length<=120?result:'';
}

export function validatePlot(value: unknown): Plot | null {
  if (!value || typeof value!=='object' || Array.isArray(value)) return null;
  const {title,expression,xMin=-6.3,xMax=6.3,yMin=-8,yMax=8,xLabel,yLabel} = value as Record<string,unknown>;
  const normalized = normalizePlotExpression(expression);
  const within = (n:unknown): n is number => typeof n==='number'&&Number.isFinite(n)&&Math.abs(n)<=10000;
  if (!normalized || !within(xMin)||!within(xMax)||!within(yMin)||!within(yMax) ||
      xMax-xMin<0.001||yMax-yMin<0.001) return null;
  return {title:typeof title==='string'?title.slice(0,120):'Function plot',
    expression:normalized,xMin,xMax,yMin,yMax,
    xLabel:typeof xLabel==='string'?xLabel.slice(0,40):'x',yLabel:typeof yLabel==='string'?yLabel.slice(0,40):'y'};
}

export function graphDeclined(question: string) {
  return /\b(?:no|without(?: (?:using|drawing|showing))?|skip|don['’]t (?:need|want|draw|show|include)(?: me)?|do not (?:draw|show|include))(?: (?:a|the|any))? (?:gr?aph(?:s|ing)?|plot(?:s|ting)?|diagram(?:s)?)\b/i.test(question);
}

function equationFrom(text:string) {
  const results=new Set<string>();
  const add=(candidate:string)=>{
    if (!equation.test(candidate)) return;
    const normalized=normalizePlotExpression(candidate.trim().replace(/[.;]+$/,''));
    if (normalized) results.add(normalized);
  };
  const prose=text.slice(0,12000).replace(/\$\$([^$]+)\$\$|\$([^$\n]+)\$|\\\((.+?)\\\)|\\\[([\s\S]+?)\\\]|\x60([^\x60\n]+)\x60/g,
    (_match, display,inline,paren,bracket,code)=>{
      add(display??inline??paren??bracket??code);
      return '';
    });
  for (const match of prose.matchAll(/\b(?:y|[a-wz]\s*\(\s*x\s*\))\s*=[^\n;,!?]{1,200}/gi)) {
    add(match[0].split(/\.(?=\s+[A-Z])|\s+(?:where|when|with|for|which|and|then|to|as|because)\b/i)[0]);
  }
  if (results.size>1) return null;
  return results.values().next().value;
}

export function choosePlot(
  proposed: Plot|null, question:string, reply:string, context:string[] = [],
): Plot | null {
  if (graphDeclined(question)) return null;
  if (proposed) return proposed;
  const asksForVisual = /\b(?:gr?aph(?:s|ing|ical)?|plot(?:s|ting)?|sketch(?:es)?|visual(?:ly|ize)?|curve(?:s)?)\b/i.test(question);
  const exploresVariation = /\b(?:changes?|vary|varies|adjust|affects?|effects?|increas\w*|decreas\w*|shift\w*)\b/i.test(question) &&
    /\b(?:parameters?|coefficients?|amplitude|slope|intercept|period|frequency|sliders?)\b/i.test(question);
  if (!asksForVisual && !exploresVariation) return null;
  const explicitExpression = question.match(/^\s*(?:(?:can|could) you |please )?(?:graph|plot|sketch)\s+(?:the (?:function|equation)\s+)?([^?\n!]+)[?!]?\s*$/i)?.[1];
  const bare = explicitExpression?.trim().replace(/[.!?]+$/,'') || '';
  const bareLooksLikeMath = /[0-9()+\-*/^\\]|^x$/i.test(bare);
  let expression = equationFrom(question);
  if (expression===undefined) expression = (bareLooksLikeMath && normalizePlotExpression(bare)) || equationFrom(reply);
  if (expression===undefined && /\b(?:it|its|these|those|each|this|same|parameters?|above)\b/i.test(question)) {
    for (const text of context) {
      expression = equationFrom(text);
      if (expression!==undefined) break;
    }
  }
  return expression ? {title:'Explore the graph',expression,xMin:-6.3,xMax:6.3,yMin:-8,yMax:8,xLabel:'x',yLabel:'y'} : null;
}
