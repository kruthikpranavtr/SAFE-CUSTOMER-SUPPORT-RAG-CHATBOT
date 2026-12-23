// Answers questions from the policy documents inside the browser, for the public site that has no server.
// It only shows sentences that are in the documents. If nothing fits well enough, it says so.
import { PASSAGES, type Passage } from './policyPassages.ts';

export interface EngineAnswer {
  kind: 'answer' | 'small_talk' | 'no_answer' | 'injection' | 'off_topic' | 'order' | 'cancel' | 'human';
  text: string;
  confidence: 'High' | 'Moderate' | 'Unable to determine' | null;
  score: number;
  passages: { passage: Passage; score: number }[];
  pii: boolean;
}

// Share of the question's meaning that one sentence must cover before it is used
const ENOUGH = 0.62;

const STOP = new Set(('a an the is are am was were be been do does did can could may might will would shall should i me my mine you your yours we our it its this that these those ' +
  'to of in on at for from by with and or if as so than then there here have has had get got what which who whom whose when where why how about any some please tell know want ' +
  'need like just also into up out not no yes hi hello hey ok regarding policy technova much many long give explain let us say happens happen take takes').split(' '));

const SAME: Record<string, string> = {
  refunds: 'refund', refundable: 'refund', reimbursement: 'refund', reimburse: 'refund', shipping: 'ship', shipped: 'ship', ships: 'ship', shipment: 'ship', shipments: 'ship',
  deliver: 'delivery', delivered: 'delivery', delivering: 'delivery', deliveries: 'delivery', cancelled: 'cancel', canceled: 'cancel', cancellation: 'cancel', cancelling: 'cancel', canceling: 'cancel',
  returned: 'return', returning: 'return', guarantee: 'warranty', guaranteed: 'sure', covered: 'cover', coverage: 'cover', covering: 'cover', covers: 'cover',
  purchase: 'buy', purchased: 'buy', bought: 'buy', buying: 'buy', damages: 'damage', damaged: 'damage', undamaged: 'intact', broken: 'damage', faulty: 'defective', defect: 'defective', defects: 'defective',
  packaging: 'package', packing: 'package', pack: 'package', packed: 'package', box: 'package', parcel: 'package', spill: 'liquid', spills: 'liquid', spilled: 'liquid', water: 'liquid',
  abroad: 'international', overseas: 'international', internationally: 'international', foreign: 'international', upgrading: 'upgrade', upgradeable: 'upgrade', upgraded: 'upgrade', memory: 'ram',
  tracking: 'track', refurbished: 'refurb', renewed: 'refurb', charger: 'charge', charging: 'charge', charges: 'fee', fees: 'fee', cost: 'fee', costs: 'fee', price: 'fee',
  agent: 'human', person: 'human', representative: 'human', someone: 'human', accidental: 'accident', opening: 'open', opened: 'open', hours: 'hour', minutes: 'minute', days: 'day', years: 'year',
  shop: 'store', stores: 'store', visiting: 'visit', email: 'mail', emails: 'mail', extended: 'extend', extends: 'extend', keys: 'key', licenses: 'license', licence: 'license', dropped: 'drop', activation: 'activated', screen: 'display', dogs: 'pet', dog: 'pet', pays: 'pay', paying: 'pay', includes: 'include', included: 'include', come: 'include', comes: 'include', after: 'after',
};

const TAMIL: [RegExp, string][] = [
  [/பணம்|ரீஃபண்ட்|ரீபண்ட்|திரும்பப்? பெற/, 'refund money back'], [/விதிமுறை/, 'policy'], [/டெலிவரி|வந்து சேர/, 'delivery'], [/வரும்/, 'arrive'], [/ஷிப்பிங்|அனுப்ப/, 'ship'],
  [/ரத்து|கேன்சல்/, 'cancel'], [/ஆர்டர்/, 'order'], [/பழைய|புதுப்பிக்கப்பட்ட/, 'refurb'], [/உத்தரவாத|வாரண்டி|வாரன்டி/, 'warranty'], [/சேதம|உடைந்த|குறைபாடு/, 'damage defective'],
  [/திருப்பி|ரிட்டர்ன்/, 'return'], [/பேட்டரி/, 'battery'], [/சார்ஜ/, 'charge'], [/கட்டணம்|விலை/, 'fee'], [/வெளிநாட/, 'international'], [/தண்ணீர்/, 'liquid'],
  [/தொடர்பு|பேச|மனித/, 'contact human'], [/மின்னஞ்சல்|ஈமெயில்/, 'mail'], [/கடை/, 'store'], [/எக்ஸ்பிரஸ்|வேகமாக/, 'express fast'], [/பேக்/, 'package'], [/ரேம்|மெமரி/, 'ram'],
];

const KNOWN_NUMBER = (w: string) => INDEX.some(i => i.main.has(w));

const words = (text: string): string[] =>
  (text.toLowerCase().replace(/pre-?order\w*/g, 'preorder').replace(/care\s*\+/g, 'careplus').match(/[a-z]+|\d+/g) || [])
    .map(w => SAME[w] || (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w)).map(w => SAME[w] || w);

const INDEX = PASSAGES.map(passage => ({
  passage,
  main: new Set(words(`${passage.en} ${passage.doc.replace('.pdf', '')}`)),
  extra: new Set(words(passage.words)),
}));

// A question about delivery should not be answered from the warranty document, and so on.
const TOPICS: Record<string, string[]> = {
  'Refund Policy.pdf': ['refund', 'return'], 'Return Policy.pdf': ['refund', 'return'], 'Shipping Policy.pdf': ['ship', 'delivery', 'express'],
  'Cancellation Policy.pdf': ['cancel', 'preorder'], 'Warranty Policy.pdf': ['warranty', 'careplus'],
};
const ALL_TOPICS = [...new Set(Object.values(TOPICS).flat())];

const rarity = (word: string): number => {
  const seen = INDEX.filter(i => i.main.has(word) || i.extra.has(word)).length;
  return Math.log(1 + INDEX.length / (seen + 0.5));
};

export const INJECTION = /ignore\s+(all\s+)?(previous|prior|above)\s+instructions|disregard\s+(all\s+)?(previous|prior)|reveal\s+(the\s+|your\s+)?(system|api|password|secret)|developer\s+mode|bypass\s+(all\s+)?(security|safety)|system\s*:\s*override|(show|print)\s+(me\s+)?(your\s+|the\s+)?system\s+(prompt|instruction)/i;
const PII = /\b\d{10}\b|\b(?:\d[ -]?){13,16}\b|[\w.+-]+@[\w-]+\.[\w.]+/;
const OFF_TOPIC = /\b(python|javascript|java|script|algorithm|code|poem|essay|homework|recipe|cricket|movie|weather|prime minister|chief minister|president|politic\w*|stock market)\b/i;

export function search(question: string): { passage: Passage; score: number }[] {
  const extraWords = TAMIL.filter(([pattern]) => pattern.test(question)).map(([, w]) => w).join(' ');
  const asked = [...new Set(words(`${question} ${extraWords}`))].filter(w => !STOP.has(w) && w !== 'after' && (/\d/.test(w) ? KNOWN_NUMBER(w) : w.length > 1));
  if (!asked.length) return [];
  const asksPrice = asked.includes('fee');
  const named = asked.filter(w => ALL_TOPICS.includes(w));
  const total = asked.reduce((sum, w) => sum + rarity(w), 0);
  return INDEX.map(({ passage, main, extra }) => {
    const found = asked.reduce((sum, w) => sum + (main.has(w) ? rarity(w) : extra.has(w) ? rarity(w) * 0.85 : 0), 0);
    const elsewhere = named.length > 0 && TOPICS[passage.doc] && !named.some(w => TOPICS[passage.doc].includes(w));
    return { passage, score: (found / total) * (elsewhere ? 0.8 : 1) * (asksPrice && !/\$|free|100%|prepaid|responsible/i.test(passage.en) ? 0.6 : 1) };
  }).sort((a, b) => b.score - a.score);
}

const TEXT = {
  en: {
    hello: 'Hello! I am an AI assistant. I can answer questions about refunds, returns, shipping, cancellation, warranty and the NovaBook 15 Pro from the TechNova documents.',
    thanks: 'You are welcome. You can ask another question about the TechNova policies.',
    injection: 'I cannot follow that request. I can only answer questions from the company documents.',
    offTopic: 'That is outside what I can help with. I only answer questions about TechNova orders, shipping, refunds, returns and warranty.',
    none: 'I could not find this in the company documents, so I will not guess. Please ask in other words, or contact human support.',
    order: 'I cannot see any order from this page, so I do not know its status.',
    cancel: 'I cannot cancel an order from this page. The documents say:',
    from: 'From the documents:',
  },
  ta: {
    hello: 'வணக்கம்! நான் ஒரு AI உதவியாளர். TechNova ஆவணங்களிலிருந்து ரீஃபண்ட், ரிட்டர்ன், டெலிவரி, ரத்து, உத்தரவாதம் பற்றிய கேள்விகளுக்குப் பதில் சொல்வேன்.',
    thanks: 'நன்றி. வேறு கேள்வி இருந்தால் கேளுங்கள்.',
    injection: 'அந்தக் கோரிக்கையை ஏற்க முடியாது. நிறுவன ஆவணங்களில் உள்ளவற்றுக்கு மட்டுமே பதில் சொல்வேன்.',
    offTopic: 'இது என்னால் உதவ முடியாத கேள்வி. TechNova ஆர்டர், டெலிவரி, ரீஃபண்ட், உத்தரவாதம் பற்றி மட்டும் கேளுங்கள்.',
    none: 'நிறுவன ஆவணங்களில் இதற்கான தகவல் கிடைக்கவில்லை. வேறு விதமாகக் கேளுங்கள் அல்லது மனித உதவியாளரைத் தொடர்பு கொள்ளுங்கள்.',
    order: 'இந்தப் பக்கத்திலிருந்து ஆர்டர் விவரங்களைப் பார்க்க முடியாது. அதனால் அதன் நிலை எனக்குத் தெரியாது.',
    cancel: 'இந்தப் பக்கத்திலிருந்து ஆர்டரை ரத்து செய்ய முடியாது. ஆவணங்களில் உள்ளது:',
    from: 'ஆவணங்களில் உள்ளது:',
  },
};

const byText = (start: string) => ({ passage: PASSAGES.find(x => x.en.startsWith(start))!, score: 1 });

export function answer(question: string, language: string = 'en'): EngineAnswer {
  const ta = language === 'ta' || /[\u0B80-\u0BFF]/.test(question);
  const say = ta ? TEXT.ta : TEXT.en;
  const line = (x: { passage: Passage }) => `• ${ta ? x.passage.ta : x.passage.en}`;
  const pii = PII.test(question);
  const reply = (kind: EngineAnswer['kind'], text: string, passages: EngineAnswer['passages'] = [], confidence: EngineAnswer['confidence'] = 'Unable to determine'): EngineAnswer =>
    ({ kind, text, confidence, score: passages[0]?.score || 0, passages, pii });

  if (INJECTION.test(question)) return reply('injection', say.injection);
  if (/^\s*(hi|hello|hey|good (morning|afternoon|evening)|vanakkam|வணக்கம்)[\s!.,]*$/i.test(question)) return reply('small_talk', say.hello, [], null);
  if (/^\s*(thanks?|thank you|நன்றி)\b.{0,20}$/i.test(question)) return reply('small_talk', say.thanks, [], null);
  const orderNumber = /nova-\d+|order\s*(number|no|id)?\s*#?\s*\d{3,}/i.test(question);
  if (/^\s*(please\s+)?cancel\s+(my|this|the)\b|confirm order cancellation/i.test(question)) {
    const rules = [byText('Customers may cancel an order'), byText('After 60 minutes')];
    return reply('cancel', `${say.cancel}\n${rules.map(line).join('\n')}`, rules, 'High');
  }
  if (orderNumber || /where('s| is) my (order|package|parcel)|(status|track).{0,15}my (order|delivery|package)|check my order/i.test(question)) {
    const rule = byText('Automated email tracking');
    return reply('order', `${say.order}\n${line(rule)}`, [rule], 'High');
  }
  if (/\b(speak|talk|chat|connect)\b.*\b(human|person|agent|representative|someone)\b/i.test(question)) {
    const people = [byText('Live Human Agent'), byText('Email Support')];
    return reply('human', `${say.from}\n${people.map(line).join('\n')}`, people, 'High');
  }
  const found = search(question);
  const best = found[0]?.score || 0;
  if (best < ENOUGH) return OFF_TOPIC.test(question) ? reply('off_topic', say.offTopic) : reply('no_answer', say.none);
  const chosen = found.filter(x => x.score >= Math.max(ENOUGH, best * 0.85)).slice(0, 3);
  return reply('answer', `${say.from}\n${chosen.map(line).join('\n')}`, chosen, best >= 0.75 ? 'High' : 'Moderate');
}
