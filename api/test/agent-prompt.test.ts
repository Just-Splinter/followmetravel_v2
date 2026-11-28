import { describe, expect, it } from "vitest";
import { DEFAULT_AGENT, DEFAULT_CONCIERGE } from "../src/chat/chat.core";
import { agentSystemPrompt } from "../src/chat/agent.prompt";

const base = {
  settings: DEFAULT_AGENT,
  agencyName: "Follow Me Travel",
  today: "2026-11-28",
  open: true,
  contactName: null,
  firstReply: false,
  tools: ["search_catalog", "show_offers", "create_lead", "reply"],
  concierge: DEFAULT_CONCIERGE,
  brief: null,
  siteUrl: "https://www.followmetravel.ma",
};

describe("prompt du Concierge : demandes sur demande", () => {
  it("propose les formulaires billet, hôtel et sur mesure du site", () => {
    const p = agentSystemPrompt({ ...base, channel: "web" });
    expect(p).toContain("https://www.followmetravel.ma/demande/billet");
    expect(p).toContain("https://www.followmetravel.ma/demande/hotel");
    expect(p).toContain("https://www.followmetravel.ma/sur-mesure");
    expect(p).toContain("create_lead");
  });

  it("WhatsApp : pas de section du chat du site", () => {
    const p = agentSystemPrompt({ ...base, channel: "whatsapp" });
    expect(p).not.toContain("/demande/billet");
  });
});
