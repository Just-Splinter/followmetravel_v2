import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { account } from "../services/account";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {

  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true); // vérifie la session au démarrage

  // ── Vérifie la session existante ──────────────────────────────────
  useEffect(() => {
    account.get()
      .then((data)=>{
        setUser(data)
      })
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, []);

  // ── Google OAuth ──────────────────────────────────────────────────
  // Appelé tel quel en onClick (l'argument est alors l'événement) ou avec
  // `{ remember: false }` depuis /connexion (« Se souvenir de moi » décoché).
  const loginWithGoogle = useCallback((opts) => {
    account.createOAuth2Session(
      "google",
      `${window.location.origin}/auth/callback`, // success redirect
      `${window.location.origin}/auth/error`,    // failure redirect
      opts?.remember !== false
    );
  }, []);

  // ── Email + mot de passe (espace client) ──────────────────────────
  const loginWithEmail = useCallback(async (email, password, remember = true) => {
    await account.createEmailPasswordSession(email, password, remember);
    const u = await account.get();
    setUser(u);
    return u;
  }, []);

  /** Inscription : la réponse est déjà le compte connecté (+ verificationSent). */
  const register = useCallback(async ({ email, password, name, remember, locale }) => {
    const u = await account.create({
      email,
      password,
      name,
      remember,
      locale,
      url: `${window.location.origin}/auth/verification`,
    });
    setUser(u);
    return u;
  }, []);

  // ── Logout ────────────────────────────────────────────────────────
  const logout = useCallback(async () => {
    await account.deleteSession("current");
    setUser(null);
  }, []);

  // ── Refresh user (appelé depuis /auth/callback) ───────────────────
  const refreshUser = useCallback(async () => {
    try {
      const u = await account.get();
      setUser(u);
      return u;
    } catch {
      setUser(null);
      return null;
    }
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, loginWithGoogle, loginWithEmail, register, logout, refreshUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}