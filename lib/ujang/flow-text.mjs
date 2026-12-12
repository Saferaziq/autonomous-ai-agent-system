const sensitive = /(?:bearer\s+\S+|\b(?:sk-|ghp_|gho_|sb_secret_|github_pat_|AIza|eyJ)[\w.-]{12,}|\d{7,12}:[\w-]{30,}|(?:password|token|secret|api[_ -]?key)\s*[:=])/i;
export function safeDraft(value){
  return typeof value==='string' && value.trim().length>0 && value.length<=6000 &&
    !sensitive.test(value) && !/["'](?:tool|tool_calls?|function_call)["']\s*:/i.test(value);
}

