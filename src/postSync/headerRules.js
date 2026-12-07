// 文章同步：临时改写请求头。
// 平台接口会校验 Origin/Referer 或特定请求头，扩展页面发出的请求带的是扩展来源，
// 这里用会话级规则临时改写，只作用于本扩展发起的请求，用完即删。
import browser from "webextension-polyfill";

// 会话规则编号段，与 background 里的动态规则互不影响
const RULE_ID_BASE = 91000;

export async function withHeaderRules(rules, fn) {
  const dnr = browser.declarativeNetRequest;
  const addRules = rules.map((rule, i) => ({
    id: RULE_ID_BASE + i,
    priority: 1,
    action: {
      type: "modifyHeaders",
      requestHeaders: Object.entries(rule.headers).map(([header, value]) => ({
        header,
        operation: "set",
        value,
      })),
    },
    condition: {
      urlFilter: rule.urlFilter,
      resourceTypes: ["xmlhttprequest"],
      initiatorDomains: [browser.runtime.id],
    },
  }));
  const removeRuleIds = addRules.map((r) => r.id);
  await dnr.updateSessionRules({ removeRuleIds, addRules });
  try {
    return await fn();
  } finally {
    await dnr.updateSessionRules({ removeRuleIds }).catch(() => {});
  }
}
