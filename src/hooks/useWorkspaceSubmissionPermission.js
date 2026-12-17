import { useEffect, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "../services/firebase";

export default function useWorkspaceSubmissionPermission(collection, uid, isAdmin, { key = "submit", inherited = true } = {}) {
  const [grant, setGrant] = useState(null);
  useEffect(() => {
    if (!uid || isAdmin) return undefined;
    return onSnapshot(doc(db, collection, uid), (snapshot) => {
      setGrant({ uid, allowed: (snapshot.data()?.permissions?.[key] ?? inherited) === true });
    }, () => {
      setGrant({ uid, allowed: false });
    });
  }, [collection, uid, isAdmin, key, inherited]);
  return isAdmin || (grant?.uid === uid && grant?.allowed === true);
}
