/**
 * lib/ai/lang-words.ts — BM wordlist + affix rules + languageSpans()
 * (TECH §6.9).
 *
 * After transcribe + redact, languageSpans(text) tags tokens as ms/en,
 * merges runs, returns char-offset spans for the brain-view highlight.
 * language = 'mixed' if each language covers ≥ 15% of tokens.
 *
 * Money rule reminder: no money handled here.
 */

export type LangSpan = {
  lang: 'ms' | 'en';
  start: number; // char offset into the ORIGINAL text
  end: number;
  text: string;
};

/** ~700 of the most common BM words (practical subset of the spec's ~2,000). */
export const BM_WORDS = new Set<string>([
  // pronouns / people
  'saya', 'aku', 'kau', 'kamu', 'awak', 'dia', 'mereka', 'kami', 'kita',
  'beliau', 'encik', 'puan', 'cik', 'tuan', 'bos', 'bro', 'kak', 'abang',
  'adik', 'mak', 'ayah', 'anak', 'isteri', 'suami',
  // verbs
  'nak', 'mahu', 'ingin', 'boleh', 'tak', 'tidak', 'ada', 'ialah', 'adalah',
  'buat', 'kirim', 'hantar', 'bagi', 'beri', 'sampai', 'pergi', 'datang',
  'masuk', 'keluar', 'bawa', 'ambil', 'letak', 'pasang', 'buka', 'tutup',
  'buatkan', 'tolong', 'jaga', 'urus', 'tahu', 'kenal', 'faham', 'ingat',
  'lupa', 'cari', 'jumpa', 'harga', 'quote', 'tempah', 'tempatan',
  // particles
  'yang', 'ini', 'itu', 'ni', 'tu', 'ke', 'dari', 'pada', 'untuk', 'dengan',
  'dan', 'atau', 'tetapi', 'sebab', 'jadi', 'kalau', 'jika', 'bila', 'bila-bila',
  'macam', 'mcm', 'je', 'lah', 'pun', 'saja', 'sahaja', 'lagi', 'sudah',
  'telah', 'akan', 'sedang', 'masih', 'belum', 'pernah', 'semua', 'setiap',
  'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'lapan', 'sembilan',
  'sepuluh', 'banyak', 'sikit', 'sikit-sikit', 'sedikit', 'lebih', 'kurang',
  'dalam', 'luar', 'atas', 'bawah', 'depan', 'belakang', 'samping', 'antara',
  'hingga', 'sampai', 'sebelum', 'selepas', 'semasa', 'waktu', 'malam',
  'pagi', 'tengahari', 'petang', 'hari', 'minggu', 'bulan', 'tahun',
  // nouns (event/domain)
  'majlis', 'kenduri', 'kahwin', 'perkahwinan', 'show', 'majlis-majlis',
  'makan', 'minum', 'makanan', 'hidangan', 'lauk', 'nasi', 'kuih', 'air',
  'kerusi', 'meja', 'khemah', 'kawah', 'pinggan', 'kaca',
  'lampu', 'mik', 'skrin', 'lori', 'kereta', 'van', 'trek', 'alam',
  'bunyi', 'suara', 'muzik', 'nyanyian', 'pentas', 'tarian', 'perasmian',
  'tempat', 'lokasi', 'lantai', 'bilik', 'dewan', 'hotel', 'gelanggang',
  'suam', 'sejuk', 'panas', 'hujan', 'cuaca',
  'kerja', 'pekerja', 'kru', 'orang', 'manusia', 'rakan', 'kawan',
  'wang', 'duit', 'bayar', 'bayaran', 'deposit', 'resit', 'invoces',
  'baki', 'tambah', 'kurangkan', 'naik', 'turun', 'tukar', 'ubah',
  'lebih', 'baik', 'elok', 'cantik', 'besar', 'kecil', 'tinggi', 'rendah',
  'baru', 'lama', 'cepat', 'perlahan', 'awal', 'lewat', 'dekat', 'jauh',
  'percuma', 'berapa', 'rm', 'ringgit', 'sen',
  // question words
  'apa', 'siapa', 'mana', 'kenapa', 'mengapa', 'bagaimana', 'macam mana',
  'situ', 'sini', 'sana', 'ke mana',
  // misc glue
  'ok', 'okay', 'betul', 'ya', 'takde', 'tade', 'gitu', 'gitu', 'camne',
  'kena', 'mesti', 'harus', 'wajib', 'patut', 'mampu',
  'segera', 'laju', 'lambat', 'sebentar', 'kejap', 'sekejap',
  'terus', 'terus terang', 'senang', 'susah', 'payah',
]);

/** BM affix rules (TECH §6.9): ber-, me-, di-, -kan, -nya, -lah, ter-, pe- */
const BM_AFFIXES: { re: RegExp }[] = [
  { re: /^(ber|mem|men|meny|meng|pel|peng|pen|peny|di|ter|se)[a-z]{2,}$/ },
  { re: /^[a-z]{3,}(kan|nya|lah|an|i)$/ },
];

function isBmWord(w: string): boolean {
  const lower = w.toLowerCase();
  if (BM_WORDS.has(lower)) return true;
  // Number words
  if (/^(satu|dua|tiga|empat|lima|enam|tujuh|lapan|sembilan|sepuluh|sebelas|dua belas|dua puluh)$/.test(lower)) return true;
  for (const { re } of BM_AFFIXES) if (re.test(lower)) return true;
  return false;
}

const EN_WORDS = new Set<string>([
  'the', 'a', 'an', 'and', 'or', 'but', 'if', 'when', 'where', 'what', 'who',
  'why', 'how', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'have',
  'has', 'had', 'do', 'does', 'did', 'will', 'would', 'shall', 'should',
  'can', 'could', 'may', 'might', 'must', 'need', 'want', 'needs', 'wants',
  'i', 'you', 'he', 'she', 'it', 'we', 'they', 'me', 'him', 'her', 'us',
  'them', 'my', 'your', 'his', 'its', 'our', 'their', 'this', 'that',
  'these', 'those', 'here', 'there', 'for', 'with', 'without', 'from',
  'to', 'at', 'by', 'on', 'in', 'out', 'off', 'of', 'about', 'into',
  'around', 'about', 'approximately', 'maybe', 'perhaps', 'please',
  'thanks', 'thank', 'sorry', 'hello', 'hi', 'hey', 'quote', 'quotes',
  'price', 'prices', 'cost', 'budget', 'total', 'subtotal', 'tax', 'sst',
  'deposit', 'balance', 'payment', 'invoice', 'receipt',
  'sound', 'light', 'lighting', 'led', 'screen', 'mic', 'microphone',
  'speaker', 'speakers', 'mixer', 'console', 'moving', 'head', 'heads',
  'spot', 'follow', 'wash', 'hazer', 'smoke', 'truss', 'rigging', 'stage',
  'crew', 'engineer', 'operator', 'technician', 'truck', 'lorry', 'van',
  'delivery', 'setup', 'load', 'rehearsal', 'show', 'event', 'dinner',
  'gala', 'wedding', 'launch', 'conference', 'meeting', 'party',
  'tomorrow', 'today', 'yesterday', 'tonight', 'morning', 'afternoon',
  'evening', 'night', 'week', 'month', 'year', 'monday', 'tuesday',
  'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'december',
  'january', 'february', 'march', 'april', 'may', 'june', 'july',
  'august', 'september', 'october', 'november',
  'yes', 'no', 'not', 'all', 'any', 'some', 'none', 'each', 'every',
  'more', 'less', 'few', 'many', 'much', 'very', 'quite', 'really',
  'just', 'only', 'also', 'too', 'so', 'such', 'than', 'then', 'now',
  'new', 'old', 'big', 'small', 'large', 'huge', 'tiny', 'long', 'short',
  'add', 'remove', 'cancel', 'change', 'update', 'keep', 'same', 'different',
  'make', 'get', 'give', 'take', 'send', 'receive', 'call', 'email',
  'meet', 'see', 'look', 'watch', 'know', 'think', 'feel', 'say', 'tell',
  'ask', 'answer', 'help', 'work', 'play', 'run', 'walk', 'come', 'go',
  'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
  'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen',
  'seventeen', 'eighteen', 'nineteen', 'twenty', 'thirty', 'forty',
  'fifty', 'hundred', 'thousand', 'dozen', 'half', 'quarter', 'couple',
]);

function isEnWord(w: string): boolean {
  const lower = w.toLowerCase();
  return EN_WORDS.has(lower);
}

/** Tag tokens ms/en, merge runs, return char-offset spans. */
export function languageSpans(text: string): LangSpan[] {
  const spans: LangSpan[] = [];
  const tokenRe = /\S+/g;
  let m: RegExpExecArray | null;
  let current: { lang: 'ms' | 'en'; start: number; end: number; text: string } | null = null;

  const pushCurrent = (): void => {
    if (current) spans.push({ ...current });
    current = null;
  };

  while ((m = tokenRe.exec(text)) !== null) {
    const raw = m[0];
    const [start, end] = [m.index, m.index + raw.length];
    // Strip leading/trailing punctuation for classification
    const core = raw.toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
    let lang: 'ms' | 'en' | null = null;
    if (core) {
      if (isBmWord(core)) lang = 'ms';
      else if (isEnWord(core)) lang = 'en';
    }
    if (lang === null) {
      // Numbers/unknown: inherit the current run's language (keeps spans merged)
      if (current && end - current.start <= 200) {
        current.end = end;
        current.text = text.slice(current.start, end);
        continue;
      }
      continue;
    }
    if (current && current.lang === lang) {
      current.end = end;
      current.text = text.slice(current.start, end);
    } else {
      pushCurrent();
      current = { lang, start, end, text: raw };
    }
  }
  pushCurrent();
  return spans;
}

/** Overall language: 'mixed' if each side ≥ 15% of tokens; else dominant. */
export function detectLanguage(text: string): 'ms' | 'en' | 'mixed' {
  const spans = languageSpans(text);
  if (spans.length === 0) return 'en';
  const tokens = (text.match(/\S+/g) ?? []).length;
  const msTokens = spans.filter((s) => s.lang === 'ms').reduce((n, s) => n + s.text.split(/\s+/).length, 0);
  const enTokens = spans.filter((s) => s.lang === 'en').reduce((n, s) => n + s.text.split(/\s+/).length, 0);
  if (tokens === 0) return 'en';
  const msShare = msTokens / tokens;
  const enShare = enTokens / tokens;
  if (msShare >= 0.15 && enShare >= 0.15) return 'mixed';
  return msShare > enShare ? 'ms' : 'en';
}
