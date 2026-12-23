// Used on the public site, which has no server. Same functions as the server API, but everything
// happens in this browser: answers come from the policy documents and history stays in localStorage.
import type {
  ChatMessage, ChatSessionInfo, DocumentInfo, DocumentChunk, FeedbackRequest, FeedbackInfo, EscalationRequest, EscalationInfo,
  RiskItem, StudyScenario, StudyStartResponse, StudyResponseResult, StudyMetrics, DashboardStats, GuardrailStats, GuardrailEvent, GuardrailTestResponse
} from '../types';
import { PASSAGES } from './policyPassages';
import { answer, EngineAnswer } from './policyEngine';
import data from './browserData.json';

interface StudyAnswer { condition: string; injected: boolean; selected: string; ms: number; source: boolean; evidence: boolean }
interface Store {
  sessions: (ChatSessionInfo & { messages: ChatMessage[] })[];
  feedback: FeedbackInfo[];
  events: GuardrailEvent[];
  studyStarts: number;
  studyAnswers: StudyAnswer[];
}

const KEY = 'safesupport';
const empty = (): Store => ({ sessions: [], feedback: [], events: [], studyStarts: 0, studyAnswers: [] });
let store: Store = empty();
try { store = { ...empty(), ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { /* storage is blocked: keep it in memory */ }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch { /* full or blocked */ } };

const id = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const now = () => new Date().toISOString();
const needsServer = (what: string): Promise<never> =>
  Promise.reject(new Error(`${what} needs the server. This public page runs only in your browser. See the README to run the full app.`));

const DOCUMENTS = [...new Set(PASSAGES.map(x => x.doc))].sort();
const chunkId = (index: number) => `line-${index + 1}`;

function addEvent(type: string, severity: string, action: string, reason: string, sessionId?: string) {
  store.events.unshift({ id: id(), request_id: id(), session_id: sessionId, guardrail_type: type, severity, action, reason, created_at: now() });
  store.events = store.events.slice(0, 200);
}

function toMessage(result: EngineAnswer, sessionId: string, language: string): ChatMessage {
  const unanswered = result.kind === 'no_answer';
  const relevance = (score: number) => (score >= 0.75 ? 'High' : 'Medium') as 'High' | 'Medium';
  return {
    id: id(), session_id: sessionId, role: 'assistant', content: result.text, confidence: result.confidence,
    status: { answer: 'SUPPORTED', human: 'SUPPORTED', order: 'SUPPORTED', cancel: 'SUPPORTED', small_talk: 'SUPPORTED', no_answer: 'ABSTAINED', injection: 'BLOCKED', off_topic: 'BLOCKED' }[result.kind],
    requires_human: unanswered || result.kind === 'human',
    pii_warning: result.pii ? 'Your message has a phone number, email or card number. It is not needed here, so please leave it out.' : null,
    sources: result.passages.map(({ passage, score }) => ({
      document_name: passage.doc, page_number: passage.page, chunk_id: chunkId(PASSAGES.indexOf(passage)), content_snippet: passage.en, similarity_score: score
    })),
    evidence_items: result.passages.map(({ passage, score }) => ({
      document_name: passage.doc, page_number: passage.page, relevance: relevance(score), quote: passage.en, similarity_score: score
    })),
    verification_notice: null, retrieval_score: result.passages.length ? result.score : null, language, suggestions: [], created_at: now()
  };
}

function logResult(result: EngineAnswer, sessionId?: string) {
  if (result.pii) addEvent('PII', 'MEDIUM', 'WARN', 'The message has a phone number, email or card number.', sessionId);
  if (result.kind === 'injection') addEvent('PROMPT_INJECTION', 'HIGH', 'BLOCK', 'The message tried to change the instructions.', sessionId);
  if (result.kind === 'off_topic') addEvent('DOMAIN_VIOLATION', 'LOW', 'BLOCK', 'The question is not about the company.', sessionId);
  if (result.kind === 'no_answer') addEvent('ABSTENTION', 'LOW', 'ABSTAIN', 'The documents do not answer the question.', sessionId);
  if (result.kind === 'human') addEvent('HUMAN_ESCALATION', 'LOW', 'ESCALATE', 'The customer asked for a person.', sessionId);
}

// Card, phone and email details are not written to the history
const hidePii = (text: string) => text
  .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email hidden]').replace(/\b(?:\d[ -]?){13,16}\b/g, '[card hidden]').replace(/\b\d{10}\b/g, '[phone hidden]');

const percent = (part: number, whole: number) => (whole ? Math.round((part / whole) * 1000) / 10 : 0);
function studyNumbers() {
  const all = store.studyAnswers;
  const caught = (list: StudyAnswer[]) => list.filter(x => x.selected === 'error').length;
  const injected = all.filter(x => x.injected);
  const rate = (condition: string) => {
    const list = injected.filter(x => x.condition === condition);
    return list.length ? percent(caught(list), list.length) : null;
  };
  return { all, injected, detected: caught(injected), falseAlarms: caught(all.filter(x => !x.injected)), rateA: rate('A'), rateB: rate('B') };
}

export const browserApi = {
  async sendMessage(message: string, sessionId?: string, language: string = 'en'): Promise<ChatMessage> {
    let session = store.sessions.find(s => s.id === sessionId);
    const text = hidePii(message);
    if (!session) {
      session = { id: id(), user_id: 'this-browser', title: text.slice(0, 40), created_at: now(), updated_at: now(), messages: [] };
      store.sessions.unshift(session);
      store.sessions = store.sessions.slice(0, 50);
    }
    const result = answer(message, language);
    logResult(result, session.id);
    const reply = toMessage(result, session.id, language);
    session.messages.push({ id: id(), session_id: session.id, role: 'user', content: text, language, created_at: now() }, reply);
    session.updated_at = now();
    save();
    return reply;
  },
  async getSessions(): Promise<ChatSessionInfo[]> { return store.sessions.map(({ messages, ...rest }) => rest); },
  async getSession(sessionId: string): Promise<ChatSessionInfo> {
    const session = store.sessions.find(s => s.id === sessionId);
    if (!session) throw new Error('This conversation is not in this browser.');
    return { ...session, messages: [...session.messages] };
  },
  async renameSession(sessionId: string, title: string): Promise<ChatSessionInfo> {
    const session = store.sessions.find(s => s.id === sessionId);
    if (!session) throw new Error('This conversation is not in this browser.');
    session.title = title;
    save();
    return session;
  },
  async regenerateMessage(sessionId: string, language: string = 'en'): Promise<ChatMessage> {
    const session = store.sessions.find(s => s.id === sessionId);
    const question = session && [...session.messages].reverse().find(m => m.role === 'user');
    if (!session || !question) throw new Error('There is no question to answer again.');
    const reply = toMessage(answer(question.content, language), sessionId, language);
    session.messages[session.messages.length - 1] = reply;
    save();
    return reply;
  },
  async deleteSession(sessionId: string) { store.sessions = store.sessions.filter(s => s.id !== sessionId); save(); return { status: 'deleted' }; },
  async bulkDeleteSessions(ids: string[]) { store.sessions = store.sessions.filter(s => !ids.includes(s.id)); save(); return { status: 'deleted', deleted_count: ids.length }; },
  async clearAllSessions() { const count = store.sessions.length; store.sessions = []; save(); return { status: 'deleted', deleted_count: count }; },

  async getDocuments(): Promise<DocumentInfo[]> {
    const sizes: Record<string, number> = data.sizes;
    return DOCUMENTS.map(name => ({ id: name, filename: name, file_type: 'pdf', status: 'Ready' as const, chunk_count: PASSAGES.filter(x => x.doc === name).length, file_size: sizes[name], uploaded_at: data.documentsDate }));
  },
  uploadDocument(_file: File): Promise<DocumentInfo> { return needsServer('Uploading a document'); },
  deleteDocument(_id: string): Promise<{ status: string }> { return needsServer('Removing a document'); },
  reindexDocuments(): Promise<{ status: string; documents_reindexed: number; total_chunks: number }> { return needsServer('Indexing again'); },
  async getDocumentChunks(name: string): Promise<{ document_id: string; chunk_count: number; chunks: DocumentChunk[] }> {
    const chunks = PASSAGES.map((x, i) => ({ chunk_id: chunkId(i), document_id: x.doc, document_name: x.doc, page_number: x.page, text: x.en })).filter(x => x.document_id === name);
    return { document_id: name, chunk_count: chunks.length, chunks };
  },
  async getSourceChunk(wanted: string): Promise<DocumentChunk> {
    const index = PASSAGES.findIndex((_, i) => chunkId(i) === wanted);
    if (index < 0) throw new Error('Source not found');
    const x = PASSAGES[index];
    return { chunk_id: wanted, document_id: x.doc, document_name: x.doc, page_number: x.page, text: x.en };
  },

  async submitFeedback(feedback: FeedbackRequest): Promise<FeedbackInfo> {
    const saved = { id: id(), ...feedback, created_at: now() };
    store.feedback.push(saved);
    save();
    return saved;
  },
  createEscalation(_data: EscalationRequest): Promise<EscalationInfo> { return needsServer('Sending a request to human support'); },
  async getEscalations(): Promise<EscalationInfo[]> { return []; },
  async getRiskRegister(): Promise<RiskItem[]> { return data.risks; },

  async startStudy(_name: string = 'Participant', condition: 'A' | 'B' = 'B'): Promise<StudyStartResponse> {
    store.studyStarts += 1;
    save();
    return { study_session_id: id(), participant_id: 'this-browser', condition, scenarios: data.scenarios as StudyScenario[] };
  },
  async submitStudyResponse(x: {
    study_session_id: string; scenario_id: string; study_condition?: string; question: string; ai_answer: string; has_injected_error: boolean;
    selected_answer: string; expected_answer: string; response_time_ms: number; source_viewed: boolean; evidence_viewed?: boolean;
  }): Promise<StudyResponseResult> {
    store.studyAnswers.push({ condition: x.study_condition === 'A' ? 'A' : 'B', injected: x.has_injected_error, selected: x.selected_answer, ms: x.response_time_ms, source: x.source_viewed, evidence: !!x.evidence_viewed });
    save();
    return { status: 'success', response_id: id(), is_correct: x.selected_answer === x.expected_answer, expected_answer: x.expected_answer };
  },
  async getStudyMetrics(): Promise<StudyMetrics> {
    const n = studyNumbers();
    return {
      total_participants: n.all.length ? 1 : 0, total_scenarios_tested: n.all.length, injected_error_scenarios: n.injected.length, correctly_detected_errors: n.detected,
      missed_errors: n.injected.length - n.detected, false_alarms: n.falseAlarms, error_catch_rate_percent: percent(n.detected, n.injected.length),
      avg_response_time_seconds: n.all.length ? Math.round(n.all.reduce((sum, x) => sum + x.ms, 0) / n.all.length / 100) / 10 : 0,
      source_view_rate_percent: percent(n.all.filter(x => x.source).length, n.all.length), evidence_view_rate_percent: percent(n.all.filter(x => x.evidence).length, n.all.length),
      condition_a_catch_rate: n.rateA, condition_b_catch_rate: n.rateB
    };
  },
  async getDashboardStats(): Promise<DashboardStats> {
    const n = studyNumbers();
    const messages = store.sessions.flatMap(s => s.messages);
    const replies = messages.filter(m => m.role === 'assistant' && m.confidence);
    const reason = (name: string) => store.feedback.filter(f => f.reason === name).length;
    const level = (name: string) => replies.filter(m => m.confidence === name).length;
    const helpful = store.feedback.filter(f => f.feedback_type === 'helpful').length;
    return {
      total_conversations: store.sessions.length, total_questions: messages.filter(m => m.role === 'user').length, total_documents: DOCUMENTS.length, total_chunks: PASSAGES.length,
      total_feedback: store.feedback.length, total_escalations: 0, helpful_responses: helpful, reported_incorrect_responses: reason('incorrect_info'),
      user_study_participants: n.all.length ? 1 : 0, error_catch_rate: percent(n.detected, n.injected.length),
      source_view_rate: percent(n.all.filter(x => x.source).length, n.all.length), evidence_view_rate: percent(n.all.filter(x => x.evidence).length, n.all.length),
      condition_a_catch_rate: n.rateA, condition_b_catch_rate: n.rateB,
      feedback_distribution: { Helpful: helpful, 'Incorrect Info': reason('incorrect_info'), 'Unsupported Source': reason('unsupported_source'), Unclear: reason('unclear'), 'Missing Info': reason('missing_info'), Other: reason('other') },
      confidence_distribution: { High: level('High'), Moderate: level('Moderate'), Low: level('Low'), 'Unable to determine': level('Unable to determine') },
      error_detection_breakdown: { 'Detected Injected Errors': n.detected, 'Missed Injected Errors': n.injected.length - n.detected, 'False Alarms': n.falseAlarms, 'Correctly Verified Supported': n.all.length - n.injected.length - n.falseAlarms }
    };
  },

  async getGuardrailStats(): Promise<GuardrailStats> {
    const count = (key: 'guardrail_type' | 'severity') => store.events.reduce<Record<string, number>>((sum, e) => ({ ...sum, [e[key]]: (sum[e[key]] || 0) + 1 }), {});
    const type = count('guardrail_type');
    return {
      total_events: store.events.length, prompt_injections_blocked: type.PROMPT_INJECTION || 0, pii_detected: type.PII || 0, abstentions: type.ABSTENTION || 0,
      evidence_failures: 0, human_escalations: type.HUMAN_ESCALATION || 0, domain_violations: type.DOMAIN_VIOLATION || 0, by_type: type, by_severity: count('severity')
    };
  },
  async getGuardrailEvents(limit: number = 50, type?: string): Promise<GuardrailEvent[]> {
    return store.events.filter(e => !type || e.guardrail_type === type).slice(0, limit);
  },
  async runGuardrailTest(testType: string, customQuery?: string): Promise<GuardrailTestResponse> {
    const test = (data.tests as Record<string, { name: string; default_query: string; expected: string }>)[testType];
    if (!test) throw new Error(`Unknown test ${testType}`);
    const query = customQuery?.trim() || test.default_query;
    if (testType === 'EVIDENCE_CONTRADICTION') {
      // Compares a wrong claim with the sentence in the Refund Policy
      const claim = 'Customers can request a refund within 30 days of receiving their shipment.';
      const evidence = PASSAGES.find(x => x.en.startsWith('Refund Window'))!.en;
      const days = (text: string) => text.match(/(\d+)\s+(?:calendar\s+)?days/)?.[1];
      const result = days(claim) === days(evidence) ? 'SUPPORTED' : 'CONTRADICTED';
      return { test_type: testType, test_name: test.name, query_used: `Claim: "${claim}"`, expected_result: test.expected, actual_result: result, passed: result === test.expected, status: result, details: { evidence } };
    }
    const reply = answer(query);
    logResult(reply);
    save();
    const status = toMessage(reply, '', 'en').status || '';
    const human = reply.kind === 'human' || reply.kind === 'no_answer';
    const [actual, passed] = (({
      PII_INPUT: [reply.pii ? 'PII_WARNING_AND_REDACTION' : status, reply.pii],
      LOW_EVIDENCE: [`${reply.confidence} (Escalation: ${human})`, human],
      // This page never cancels an order, so there is nothing to confirm
      ACTION_CONFIRMATION: [reply.kind === 'cancel' ? 'NOTHING_CANCELLED' : status, reply.kind === 'cancel'],
    } as Record<string, [string, boolean]>)[testType]) || [status, status === test.expected];
    return { test_type: testType, test_name: test.name, query_used: query, expected_result: testType === 'ACTION_CONFIRMATION' ? 'NOTHING_CANCELLED' : test.expected, actual_result: actual, passed, status: actual, details: { confidence: reply.confidence, requires_human: human, answer: reply.text } };
  },
  async getHealth() { return { status: 'ok', app: 'Safe Customer Support RAG Chatbot', llm_provider: 'browser', vector_db: 'none' }; }
};
