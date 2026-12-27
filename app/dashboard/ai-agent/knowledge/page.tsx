import { KnowledgeBase } from "@/components/ai-agent/KnowledgeBase"
import { UnansweredQuestions } from "@/components/ai-agent/UnansweredQuestions"
export default function AiAgentKnowledgePage() {
  return (
    <div className="space-y-6">
      <KnowledgeBase />
      <UnansweredQuestions />
    </div>
  )
}
