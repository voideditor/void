import "./Answered.css";

/**
 * What the user answered an agent's questions with (docs/design.md, Asks), where they were asked: never the user's bubble, as it
 * isn't a message of theirs (it went back to the agent as its question's answer, never as their words: the user's call, Dec 22,
 * "we want to make this into a special looking component not a user message"). A box alone under the question, no word over it
 * (Dec 23: "dont say Answered above the thing jst have the block under it"); in it, each question in --muted and its answer
 * under it in the text's color, nothing bold.
 */
export function Answered({ answers }: { answers: [question: string, answer: string][] }) {
  return (
    <div className="answered" role="group" aria-label="Answered">
      {answers.map(([question, answer], i) => (
        <div key={i} className="answered-row">
          <span className="answered-question">{question}</span>
          <span className="answered-answer">{answer}</span>
        </div>
      ))}
    </div>
  );
}
