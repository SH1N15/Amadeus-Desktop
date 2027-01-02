'use strict';

// 统一将微旁白里偶发残留的第三人称“他”归一为第一人称“我”，保持面对面沉浸视角
function normalizeAsidePerson(text) {
  let s = String(text || '').trim().replace(/^[（(]+|[）)]+$/g, '').trim();
  if (!s) return '';
  s = s
    .replace(/(朝|向|对|望向|看向|盯着|瞄向|瞥向|贴近|靠近|挨近|凑近|转向|迎着|顺着|避开|躲开|接过|递给|推给|递到|推到|塞给|塞进|抓着|拉着|扯着|挽着|靠在|偎在|抵在|落在|停在|回到|放在|搭在|拍了拍|戳了戳|拽了拽|瞥了|看了|望了|瞄了|瞪了|盯了)他/g, '$1我')
    .replace(/在他(身旁|身边|面前|眼前|耳边|手边|肩头|怀里|眼里|脸上|手心|指尖)/g, '在我$1')
    .replace(/离他/g, '离我')
    .replace(/被他/g, '被我')
    .replace(/和他/g, '和我')
    .replace(/替他/g, '替我')
    .replace(/替她/g, '替自己')
    .replace(/他的/g, '我的')
    .replace(/^她(?=[，,、\s]|微|轻|悄|默|垂|抬|偏|侧|抿|眨|咬|低|缓|把|将|指|唇|眼|眉|耳|颊|肩|手)/, '');
  return s;
}

function isUntranslatedJa(candidate, originalJa = '') {
  const s = String(candidate || '').replace(/[¦／\s]/g, '').trim();
  if (!s) return false;
  const orig = String(originalJa || '').replace(/[¦／\s]/g, '').trim();
  if (orig && orig.length >= 6 && (s === orig || (s.length >= 12 && orig.startsWith(s.slice(0, Math.min(s.length, 24)))))) {
    return true;
  }
  const hiraCount = (s.match(/[\u3040-\u309f]/g) || []).length;
  if (hiraCount < 4) return false;
  const kanaCount = (s.match(/[\u3040-\u309f\u30a0-\u30ff]/g) || []).length;
  const letterCount = (s.match(/[\u3040-\u30ff\u4e00-\u9fff]/g) || []).length;
  if (!letterCount) return false;
  return hiraCount >= 6 && (kanaCount / letterCount) >= 0.22;
}

function normalizeLabelPrefixes(raw) {
  return String(raw || '')
    .replace(/(^|\n)\s*(?:[-*•]\s*)?(?:\*{1,2}|【|\[)?\s*(台词|旁白)\s*(?:\*{1,2}|】|\])?\s*[：:]\s*/g, '$1$2：')
    .trim();
}

function parseCombinedTranslation(raw, originalSpoken = '', originalAside = '') {
  const text = normalizeLabelPrefixes(raw);
  if (!text) return { zh: '', asideZh: '' };
  const lineMatch = text.match(/(?:^|\n)\s*台词[：:]\s*([\s\S]*?)(?=(?:\n\s*旁白[：:])|$)/);
  const asideMatch = text.match(/(?:^|\n)\s*旁白[：:]\s*([\s\S]*?)(?=(?:\n\s*台词[：:])|$)/);
  if (lineMatch || asideMatch) {
    let zh = lineMatch ? lineMatch[1].replace(/\s*\n+\s*/g, ' ').trim().replace(/^["「『]+|["」』]+$/g, '').trim() : '';
    let asideZh = asideMatch ? normalizeAsidePerson(asideMatch[1].replace(/\s*\n+\s*/g, ' ').trim()) : '';
    if (isUntranslatedJa(zh, originalSpoken)) zh = '';
    if (isUntranslatedJa(asideZh, originalAside)) asideZh = '';
    return { zh, asideZh };
  }
  const rawLines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const lines = rawLines.filter((l) => !isUntranslatedJa(l, originalSpoken) && !isUntranslatedJa(l, originalAside));
  if (!lines.length) return { zh: '', asideZh: '' };
  const cleanLine = (l) => l.replace(/^台词[：:]\s*/, '').replace(/^["「『]+|["」』]+$/g, '').trim();
  if (lines.length === 1) {
    return { zh: cleanLine(lines[0]), asideZh: '' };
  }
  // 如果原文台词带 ¦ 分句标记，带 ¦ 的行必然是台词而非旁白
  if (String(originalSpoken || '').includes('¦')) {
    const spokenLines = [];
    const asideLines = [];
    for (const l of lines) {
      if (l.includes('¦')) spokenLines.push(cleanLine(l));
      else asideLines.push(l);
    }
    if (spokenLines.length) {
      return {
        zh: spokenLines.join(' ').trim(),
        asideZh: normalizeAsidePerson(asideLines.join(' ').replace(/^旁白[：:]\s*/, '')),
      };
    }
  }
  // 无标签多行兜底：末行通常是简短旁白，前面全部归入台词，防止多段台词整段漏进旁白
  return {
    zh: lines.slice(0, -1).map(cleanLine).join(' ').trim(),
    asideZh: normalizeAsidePerson(lines[lines.length - 1].replace(/^旁白[：:]\s*/, '')),
  };
}

function isLikelyTruncatedZh(zh, originalJa) {
  const s = String(zh || '').trim();
  if (!s) return true;
  if (isUntranslatedJa(s, originalJa)) return true;
  // 若译文停在未闭合的逗号/顿号/冒号/分号，且原文并非以停顿符号收尾，判定为半句截断
  if (/[，,、：:；;]$/.test(s) && !/[、，,：:；;]$/.test(String(originalJa || '').trim())) return true;
  return false;
}

function isMisparsedAsideZh(asideZh, originalAside, originalSpoken = '') {
  const s = String(asideZh || '').trim();
  if (!s) return true;
  if (isLikelyTruncatedZh(s, originalAside)) return true;
  if (String(originalSpoken || '').includes('¦') && s.includes('¦')) return true;
  const origLen = String(originalAside || '').trim().length;
  if (origLen > 0 && origLen <= 50 && s.length > Math.max(180, origLen * 5)) return true;
  return false;
}

module.exports = {
  normalizeAsidePerson,
  isUntranslatedJa,
  parseCombinedTranslation,
  isLikelyTruncatedZh,
  isMisparsedAsideZh,
};
