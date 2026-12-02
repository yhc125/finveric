import { useState } from "react";
import { Copy } from "lucide-react";
import { Button } from "../../shared/button.tsx";
import s from "./channel.module.css";

export function CertificateNumber({ id }: { id: string }) {
  const [feedback, setFeedback] = useState("");
  const copy = async () => {
    setFeedback("");
    try {
      await navigator.clipboard.writeText(id);
      setFeedback("증명서 번호를 복사했어요.");
    } catch {
      setFeedback("복사하지 못했어요. 번호를 직접 선택해 복사해 주세요.");
    }
  };

  return (
    <div className={s.certificateNumber}>
      <code>{id}</code>
      <Button type="button" variant="outline" onClick={() => void copy()}>
        <Copy size={16} aria-hidden="true" />
        증명서 번호 복사
      </Button>
      <span className={s.certificateCopyStatus} role="status">
        {feedback}
      </span>
    </div>
  );
}
