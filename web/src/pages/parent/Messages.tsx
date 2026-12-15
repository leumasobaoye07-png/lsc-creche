import { useOutletContext } from "react-router-dom";
import { useAuth } from "../../lib/auth";
import { CRECHE_NAME } from "../../lib/messages";
import Thread from "../../components/Thread";

export default function Messages() {
  const { familyId } = useAuth();
  const refresh = useOutletContext<(() => void) | undefined>();
  return (
    <div>
      <h1 className="large" style={{ marginBottom: 2 }}>Messages</h1>
      <p className="muted small" style={{ margin: "0 0 4px" }}>Private chat with {CRECHE_NAME}. You can send photos too.</p>
      {familyId && <Thread familyId={familyId} side="parent" onRead={refresh} />}
    </div>
  );
}
