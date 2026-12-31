import { ArrowUp, Mic } from "lucide-react";

/**
 * An input box's own two marks, in one place, each at the size it's drawn for: Send's arrow (Composer) and dictation's mic
 * (Dictation). lucide's for now; the box's own, once drawn, take this file's place in one line.
 */
export const SendGlyph = () => <ArrowUp size={20} />;
export const MicGlyph = () => <Mic size={16} />;
