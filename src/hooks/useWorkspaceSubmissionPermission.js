import { useEffect, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "../services/firebase";

export default function useWorkspaceSubmissionPermission(collection, uid, isAdmin) {
  const [grant, setGrant] = useState(null);
  useEffect(() => {
    if (!uid || isAdmin) return undefined;
    return onSnapshot(doc(db, collection, uid), (snapshot) => {
      setGrant({ uid, allowed: snapshot.data()?.permissions?.submit !== false });
    }, () => {
      setGrant({ uid, allowed: false });
    });
  }, [collection, uid, isAdmin]);
  return isAdmin || (grant?.uid === uid && grant?.allowed === true);
}
