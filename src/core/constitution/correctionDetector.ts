export type CorrectionTarget = 'soul' | 'rules' | 'memory';

export interface CorrectionCandidate {
  target: CorrectionTarget;
  trigger: string;
  ruleText: string;
}

interface TriggerPattern {
  trigger: string;
  regex: RegExp;
}

const CORRECTION_TRIGGERS: readonly TriggerPattern[] = [
  { trigger: '以后', regex: /(?:^|[\s，,。；;])以后(?:都|要|不要|别)?/u },
  { trigger: '今后', regex: /(?:^|[\s，,。；;])今后(?:都|要|不要|别)?/u },
  { trigger: '记住', regex: /(?:^|[\s，,。；;])请?记住[：:,，]?/u },
  { trigger: '别再', regex: /(?:^|[\s，,。；;])别再/u },
  { trigger: '不要再', regex: /(?:^|[\s，,。；;])不要再/u },
  { trigger: '每次都', regex: /每次都/u },
  { trigger: '请始终', regex: /请?始终/u },
  { trigger: 'from now on', regex: /\bfrom now on\b/i },
  { trigger: 'remember to', regex: /\bremember to\b/i },
  { trigger: "don't ever", regex: /\b(?:don't|do not) ever\b/i },
  { trigger: 'never ', regex: /\bnever\s+(?:use|add|create|modify|delete|write|reply|respond)\b/i },
  { trigger: 'always ', regex: /\balways\s+(?:use|add|include|keep|write|reply|respond|format)\b/i },
  { trigger: 'stop ', regex: /\bstop\s+(?:adding|using|writing|changing|wrapping)\b/i },
];

const SOUL_KEYWORDS = /语气|风格|人设|称呼|说话|表达|中文|英文|tone|style|persona|concise|brief/iu;
const RULES_KEYWORDS = /目录|文件夹|路径|命名|格式|模板|标签|链接|规范|规矩|frontmatter|wikilink|folder|naming|format|schema/iu;

function stripCodeBlocks(text: string): string {
  return text.replace(/```[\s\S]*?```/g, ' ').trim();
}

function classifyCorrectionTarget(text: string): CorrectionTarget {
  if (SOUL_KEYWORDS.test(text)) {
    return 'soul';
  }
  if (RULES_KEYWORDS.test(text)) {
    return 'rules';
  }
  return 'memory';
}

/**
 * Zero-cost local detector that spots persistent correction/preference cues in a
 * user turn so the UI can optionally offer saving them to `SOUL.md`, `RULES.md`, or `MEMORY.md`.
 */
export function detectCorrectionSuggestion(userText: string): CorrectionCandidate | null {
  const cleaned = stripCodeBlocks(userText);
  if (cleaned.length < 8) {
    return null;
  }

  for (const { trigger, regex } of CORRECTION_TRIGGERS) {
    if (!regex.test(cleaned)) {
      continue;
    }
    const ruleText = cleaned.replace(/\s+/g, ' ').trim().slice(0, 240);
    // Avoid flagging pure informational questions without imperative cues.
    if (/[?？]$/.test(cleaned) && !/(?:记住|remember|from now on|别再|不要再)/iu.test(cleaned)) {
      return null;
    }
    return {
      target: classifyCorrectionTarget(cleaned),
      trigger,
      ruleText,
    };
  }

  return null;
}
