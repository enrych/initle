import { useState } from "react";
import { getIdentity, saveIdentity } from "../../shared/player/identity";
import { cachedMe, ensureProfile, nameToPlayAs } from "../../shared/player/player";
import { errorMessage } from "../../shared/ui/errorMessage";
import { NAME_MISSING, NamePicker } from "../../shared/ui/NamePicker";
import { toast } from "../../shared/ui/Toasts";

/** The player's name, with Save once it is changed. */
export function NameEditor() {
  const [name, setName] = useState(nameToPlayAs);
  const [savedName, setSavedName] = useState(() => getIdentity().name);
  const [isSaving, setIsSaving] = useState(false);
  const isChanged = name.trim() !== savedName;

  const save = async () => {
    const clean = name.trim();
    if (!clean) return toast(NAME_MISSING, "bad");
    setIsSaving(true);
    try {
      await saveName(clean);
      setName(clean);
      setSavedName(clean);
      toast("Saved", "good");
    } catch (e) {
      toast(errorMessage(e), "bad");
    } finally {
      setIsSaving(false);
    }
  };
  return <NamePicker name={name} onName={setName} onSave={isChanged ? () => void save() : undefined} saving={isSaving} />;
}

/** Saves on this device and, for a player the server has (friends, leaderboards), there too; a refusal there undoes it here. */
async function saveName(name: string) {
  const before = getIdentity().name;
  saveIdentity({ name });
  try {
    if (cachedMe()) await ensureProfile();
  } catch (e) {
    saveIdentity({ name: before });
    throw e;
  }
}
