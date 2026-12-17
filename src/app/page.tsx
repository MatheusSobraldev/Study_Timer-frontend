"use client";

import type { CSSProperties } from "react";
import { FormEvent, useEffect, useMemo, useRef, useState } from "react";

import "./page.css";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3333/api";

type AuthMode = "login" | "register";
type TimerStatus = "idle" | "running" | "paused";
type CompletionSound =
  | "disco"
  | "mario"
  | "vitoria"
  | "congrats"
  | "voila"
  | "bob1"
  | "bob2"
  | "hanna";

const completionSoundPaths: Record<CompletionSound, string> = {
  disco: "/audio/completion.mp3",
  mario: "/audio/mario.mp3",
  vitoria: "/audio/vitoria.mp3",
  congrats: "/audio/congrats.mp3",
  voila: "/audio/voila.mp3",
  bob1: "/audio/Bob1.mp3",
  bob2: "/audio/Bob2.mp3",
  hanna: "/audio/hannah-montana.mp3"
};

interface User {
  id: string;
  name: string;
  email: string;
  createdAt: string;
}

interface StudySession {
  id: string;
  userId: string;
  title: string;
  subject?: string;
  durationInSeconds: number;
  durationInMinutes: number;
  startedAt: string;
  finishedAt: string;
  notes?: string;
  createdAt: string;
}

interface SessionsResponse {
  sessions: StudySession[];
  summary: {
    totalSessions: number;
    totalSeconds: number;
    totalMinutes: number;
  };
}

interface AuthResponse {
  user: User;
  token: string;
}

interface UserSettings {
  defaultTimerMinutes: number;
  completionSoundEnabled: boolean;
  completionSoundVolume: number;
  completionSound: CompletionSound;
  pauseAlertMinutes: number;
  dailyGoalMinutes: number;
  autoStartTimer: boolean;
  reduceAnimations: boolean;
}

interface SettingsResponse {
  settings: UserSettings;
}

const tokenStorageKey = "timer-estudo-token";
const userStorageKey = "timer-estudo-user";
const pendingSessionStorageKey = "timer-estudo-pending-session";
const defaultSettings: UserSettings = {
  defaultTimerMinutes: 25,
  completionSoundEnabled: true,
  completionSoundVolume: 75,
  completionSound: "disco",
  pauseAlertMinutes: 5,
  dailyGoalMinutes: 60,
  autoStartTimer: false,
  reduceAnimations: false
};

function normalizeSettings(receivedSettings: Partial<UserSettings>): UserSettings {
  const completionSound =
    receivedSettings.completionSound ?? defaultSettings.completionSound;

  return {
    ...defaultSettings,
    ...receivedSettings,
    completionSound:
      completionSound in completionSoundPaths ? completionSound : "disco"
  };
}

function formatClock(totalSeconds: number) {
  const minutes = Math.floor(totalSeconds / 60)
    .toString()
    .padStart(2, "0");
  const seconds = (totalSeconds % 60).toString().padStart(2, "0");

  return `${minutes}:${seconds}`;
}

function formatDateTime(value: string) {
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short"
  }).format(new Date(value));
}

function formatMinutes(totalMinutes: number) {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  if (hours === 0) {
    return `${minutes} min`;
  }

  return `${hours}h ${minutes.toString().padStart(2, "0")}min`;
}

function formatDuration(totalSeconds: number) {
  const safeSeconds = Math.max(0, Math.round(totalSeconds));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const seconds = safeSeconds % 60;

  if (hours > 0) {
    return `${hours}h ${minutes.toString().padStart(2, "0")}min ${seconds
      .toString()
      .padStart(2, "0")}s`;
  }

  if (minutes > 0) {
    return `${minutes}min ${seconds.toString().padStart(2, "0")}s`;
  }

  return `${seconds}s`;
}

function getSessionDurationInSeconds(session: StudySession) {
  return (
    session.durationInSeconds ?? Math.round(session.durationInMinutes * 60)
  );
}

function getLocalDateKey(date: Date) {
  const year = date.getFullYear();
  const month = (date.getMonth() + 1).toString().padStart(2, "0");
  const day = date.getDate().toString().padStart(2, "0");

  return `${year}-${month}-${day}`;
}

function moveDate(date: Date, amount: number) {
  const movedDate = new Date(date);
  movedDate.setDate(movedDate.getDate() + amount);
  return movedDate;
}

function getHistoryDateLabel(dayKey: string, currentDayKey: string) {
  if (dayKey === currentDayKey) {
    return "Hoje";
  }

  const [currentYear, currentMonth, currentDay] = currentDayKey
    .split("-")
    .map(Number);
  const yesterdayKey = getLocalDateKey(
    moveDate(new Date(currentYear, currentMonth - 1, currentDay), -1)
  );

  if (dayKey === yesterdayKey) {
    return "Ontem";
  }

  const [year, month, day] = dayKey.split("-").map(Number);

  return new Intl.DateTimeFormat("pt-BR", {
    weekday: "long",
    day: "2-digit",
    month: "long",
    year: "numeric"
  }).format(new Date(year, month - 1, day));
}

function getTimerStatusLabel(status: TimerStatus) {
  const labels: Record<TimerStatus, string> = {
    idle: "Pronto",
    running: "Rodando",
    paused: "Pausado"
  };

  return labels[status];
}

function validateAuthForm(
  mode: AuthMode,
  values: { name: string; email: string; password: string }
) {
  const trimmedName = values.name.trim();
  const trimmedEmail = values.email.trim();
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  if (mode === "register" && trimmedName.length < 3) {
    return "Informe um nome com pelo menos 3 caracteres.";
  }

  if (!trimmedEmail) {
    return "Informe seu e-mail.";
  }

  if (!emailRegex.test(trimmedEmail)) {
    return "Informe um e-mail válido.";
  }

  if (!values.password) {
    return "Informe sua senha.";
  }

  if (values.password.length < 6) {
    return "A senha precisa ter pelo menos 6 caracteres.";
  }

  if (/\s/.test(values.password)) {
    return "A senha nao pode ter espaços.";
  }

  return "";
}

async function requestApi<T>(
  path: string,
  options: RequestInit = {},
  token?: string
) {
  let response: Response;

  try {
    response = await fetch(`${API_URL}${path}`, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...options.headers
      }
    });
  } catch {
    throw new Error(
      "Não foi possível conectar ao servidor. Verifique se o backend esta rodando e se a URL da API está correta."
    );
  }

  if (!response.ok) {
    const error = await response.json().catch(() => null);
    const message = error?.message ?? "N\u00e3o foi poss\u00edvel concluir a opera\u00e7\u00e3o.";
    const normalizedMessage = message.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    if (response.status === 401 && /token|autenticad|usuario nao encontrado/i.test(normalizedMessage)) {
      throw new Error("Sua sess\u00e3o expirou. Entre novamente para salvar seu estudo.");
    }
    throw new Error(message);
  }

  if (response.status === 204) {
    return null as T;
  }

  return response.json() as Promise<T>;
}

export default function Home() {
  const completionHandledRef = useRef(false);
  const recordedSecondsRef = useRef(0);
  const runningSinceRef = useRef<number | null>(null);
  const elapsedBeforeRunRef = useRef(0);
  const completionAudioRef = useRef<HTMLAudioElement | null>(null);
  const settingsPreviewAudioRef = useRef<HTMLAudioElement | null>(null);
  const pauseAlertTimeoutRef = useRef<number | null>(null);
  const [authMode, setAuthMode] = useState<AuthMode>("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [sessions, setSessions] = useState<StudySession[]>([]);
  const [summary, setSummary] = useState<SessionsResponse["summary"]>({
    totalSessions: 0,
    totalSeconds: 0,
    totalMinutes: 0
  });
  const [title, setTitle] = useState("Sessão de foco");
  const [subject, setSubject] = useState("");
  const [notes, setNotes] = useState("");
  const [timerMinutes, setTimerMinutes] = useState(25);
  const [secondsLeft, setSecondsLeft] = useState(25 * 60);
  const [startedAt, setStartedAt] = useState<Date | null>(null);
  const [timerStatus, setTimerStatus] = useState<TimerStatus>("idle");
  const [showPauseAlert, setShowPauseAlert] = useState(false);
  const [showReport, setShowReport] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [currentDayKey, setCurrentDayKey] = useState(() =>
    getLocalDateKey(new Date())
  );
  const [settings, setSettings] = useState<UserSettings>(defaultSettings);
  const [settingsDraft, setSettingsDraft] =
    useState<UserSettings>(defaultSettings);
  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const [settingsError, setSettingsError] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const progress = useMemo(() => {
    const totalSeconds = timerMinutes * 60;

    if (totalSeconds <= 0) {
      return 0;
    }

    return Math.round(((totalSeconds - secondsLeft) / totalSeconds) * 100);
  }, [secondsLeft, timerMinutes]);

  const report = useMemo(() => {
    const secondsByDay = new Map<string, number>();

    sessions.forEach((session) => {
      const dayKey = getLocalDateKey(new Date(session.startedAt));
      const currentSeconds = secondsByDay.get(dayKey) ?? 0;
      secondsByDay.set(
        dayKey,
        currentSeconds + getSessionDurationInSeconds(session)
      );
    });

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const chartDays = Array.from({ length: 7 }, (_, index) => {
      const date = moveDate(today, index - 6);
      const key = getLocalDateKey(date);

      return {
        key,
        label: new Intl.DateTimeFormat("pt-BR", { weekday: "short" })
          .format(date)
          .replace(".", ""),
        dayNumber: date.getDate().toString().padStart(2, "0"),
        seconds: secondsByDay.get(key) ?? 0
      };
    });

    let streakCursor = today;

    if (!secondsByDay.has(getLocalDateKey(streakCursor))) {
      streakCursor = moveDate(streakCursor, -1);
    }

    let currentStreak = 0;

    while (secondsByDay.has(getLocalDateKey(streakCursor))) {
      currentStreak += 1;
      streakCursor = moveDate(streakCursor, -1);
    }

    return {
      accessedDays: secondsByDay.size,
      chartDays,
      currentStreak,
      maxDailySeconds: Math.max(...chartDays.map((day) => day.seconds), 1),
      todaySeconds: secondsByDay.get(getLocalDateKey(today)) ?? 0
    };
  }, [sessions]);

  const todaySessions = useMemo(
    () =>
      sessions.filter(
        (session) =>
          getLocalDateKey(new Date(session.startedAt)) === currentDayKey
      ),
    [currentDayKey, sessions]
  );

  const historyGroups = useMemo(() => {
    const sessionsByDay = new Map<string, StudySession[]>();

    sessions.forEach((session) => {
      const dayKey = getLocalDateKey(new Date(session.startedAt));
      const daySessions = sessionsByDay.get(dayKey) ?? [];
      daySessions.push(session);
      sessionsByDay.set(dayKey, daySessions);
    });

    return Array.from(sessionsByDay.entries())
      .map(([dayKey, daySessions]) => ({
        dayKey,
        label: getHistoryDateLabel(dayKey, currentDayKey),
        sessions: daySessions,
        totalSeconds: daySessions.reduce(
          (total, session) => total + getSessionDurationInSeconds(session),
          0
        )
      }))
      .sort((first, second) => second.dayKey.localeCompare(first.dayKey));
  }, [currentDayKey, sessions]);

  async function retryPendingStudySession(currentToken: string) {
    const pendingSession = localStorage.getItem(pendingSessionStorageKey);
    if (!pendingSession) return;

    await requestApi<StudySession>(
      "/study-sessions",
      { method: "POST", body: pendingSession },
      currentToken
    );
    localStorage.removeItem(pendingSessionStorageKey);
  }

  async function loadSessions(currentToken: string) {
    const data = await requestApi<SessionsResponse>(
      "/study-sessions",
      {},
      currentToken
    );

    const normalizedSessions = data.sessions.map((session) => ({
      ...session,
      durationInSeconds: getSessionDurationInSeconds(session)
    }));
    const totalSeconds =
      data.summary.totalSeconds ?? Math.round(data.summary.totalMinutes * 60);

    setSessions(normalizedSessions);
    setSummary({
      ...data.summary,
      totalSeconds,
      totalMinutes: totalSeconds / 60
    });
  }

  async function loadSettings(
    currentToken: string,
    startAutomatically = false
  ) {
    const data = await requestApi<SettingsResponse>(
      "/settings",
      {},
      currentToken
    );

    const loadedSettings = normalizeSettings(data.settings);

    setSettings(loadedSettings);
    setSettingsDraft(loadedSettings);

    if (timerStatus === "idle") {
      setTimerMinutes(loadedSettings.defaultTimerMinutes);
      setSecondsLeft(loadedSettings.defaultTimerMinutes * 60);

      if (startAutomatically && loadedSettings.autoStartTimer) {
        completionHandledRef.current = false;
        recordedSecondsRef.current = 0;
        setStartedAt(new Date());
        elapsedBeforeRunRef.current = 0;
        runningSinceRef.current = Date.now();
        setTimerStatus("running");
      }
    }
  }

  useEffect(() => {
    const audio = new Audio(completionSoundPaths[settings.completionSound]);
    audio.preload = "auto";
    audio.volume = settings.completionSoundVolume / 100;
    completionAudioRef.current = audio;

    return () => {
      audio.pause();

      if (completionAudioRef.current === audio) {
        completionAudioRef.current = null;
      }
    };
  }, [settings.completionSound]);

  useEffect(() => {
    if (completionAudioRef.current) {
      completionAudioRef.current.volume = settings.completionSoundVolume / 100;
    }
  }, [settings.completionSoundVolume]);

  useEffect(() => {
    if (settingsPreviewAudioRef.current) {
      settingsPreviewAudioRef.current.volume =
        settingsDraft.completionSoundVolume / 100;
    }
  }, [settingsDraft.completionSoundVolume]);

  useEffect(() => {
    if (showSettings) {
      return;
    }

    settingsPreviewAudioRef.current?.pause();
    settingsPreviewAudioRef.current = null;
  }, [showSettings]);

  useEffect(() => {
    const storedToken = localStorage.getItem(tokenStorageKey);
    const storedUser = localStorage.getItem(userStorageKey);

    if (!storedToken || !storedUser) {
      return;
    }

    setToken(storedToken);
    setUser(JSON.parse(storedUser) as User);
    void loadSettings(storedToken, true).catch(() => {
      setError("Não foi possível carregar suas configurações.");
    });
    loadSessions(storedToken).catch(() => {
      localStorage.removeItem(tokenStorageKey);
      localStorage.removeItem(userStorageKey);
      setToken(null);
      setUser(null);
    });
  }, []);

  useEffect(() => {
    if (timerStatus !== "running") {
      return;
    }

    const tick = () => {
      const runStartedAt = runningSinceRef.current;
      if (runStartedAt === null) return;

      const elapsed =
        elapsedBeforeRunRef.current +
        Math.floor((Date.now() - runStartedAt) / 1000);
      const totalDurationInSeconds = timerMinutes * 60;
      const remaining = Math.max(0, totalDurationInSeconds - elapsed);
      setSecondsLeft(remaining);

      if (remaining > 0 || completionHandledRef.current) return;

      completionHandledRef.current = true;
      runningSinceRef.current = null;
      elapsedBeforeRunRef.current = totalDurationInSeconds;
      setTimerStatus("idle");
      void playCompletionSound();

      const unsavedSeconds =
        totalDurationInSeconds - recordedSecondsRef.current;
      const timerStartedAt =
        startedAt ?? new Date(Date.now() - totalDurationInSeconds * 1000);
      const segmentStartedAt = new Date(
        timerStartedAt.getTime() + recordedSecondsRef.current * 1000
      );

      if (unsavedSeconds > 0) {
        void saveSession(unsavedSeconds, segmentStartedAt).then((saved) => {
          if (saved) {
            recordedSecondsRef.current = totalDurationInSeconds;
            return;
          }
          recordedSecondsRef.current = Math.max(0, totalDurationInSeconds - unsavedSeconds);
          setSecondsLeft(0);
          setTimerStatus("paused");
          setMessage("O tempo foi conclu\u00eddo, mas n\u00e3o foi salvo. Entre novamente e tente salvar de novo.");
        });
      }
    };

    tick();
    const intervalId = window.setInterval(tick, 250);
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") tick();
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [startedAt, timerMinutes, timerStatus]);

  useEffect(() => {
    if (timerStatus === "idle") {
      setSecondsLeft(timerMinutes * 60);
    }
  }, [timerMinutes, timerStatus]);

  useEffect(() => {
    return () => clearPauseAlertTimeout();
  }, []);

  useEffect(() => {
    let dayChangeTimeout: number | null = null;

    function updateCurrentDay() {
      const now = new Date();
      setCurrentDayKey(getLocalDateKey(now));

      const nextDay = new Date(now);
      nextDay.setHours(24, 0, 1, 0);
      dayChangeTimeout = window.setTimeout(
        updateCurrentDay,
        nextDay.getTime() - now.getTime()
      );
    }

    updateCurrentDay();

    return () => {
      if (dayChangeTimeout !== null) {
        window.clearTimeout(dayChangeTimeout);
      }
    };
  }, []);

  useEffect(() => {
    if (!showReport && !showHistory && !showSettings) {
      return;
    }

    const previousOverflow = document.body.style.overflow;

    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setShowReport(false);
        setShowHistory(false);
        setShowSettings(false);
      }
    }

    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", closeOnEscape);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [showHistory, showReport, showSettings]);

  function clearPauseAlertTimeout() {
    if (pauseAlertTimeoutRef.current !== null) {
      window.clearTimeout(pauseAlertTimeoutRef.current);
      pauseAlertTimeoutRef.current = null;
    }
  }

  function schedulePauseAlert() {
    clearPauseAlertTimeout();
    pauseAlertTimeoutRef.current = window.setTimeout(() => {
      setShowPauseAlert(true);
      pauseAlertTimeoutRef.current = null;
    }, settings.pauseAlertMinutes * 60 * 1000);
  }

  async function handleAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");

    const validationError = validateAuthForm(authMode, {
      name,
      email,
      password
    });

    if (validationError) {
      setError(validationError);
      return;
    }

    setIsLoading(true);

    try {
      const payload =
        authMode === "register"
          ? { name: name.trim(), email: email.trim(), password }
          : { email: email.trim(), password };
      const data = await requestApi<AuthResponse>(
        authMode === "register" ? "/auth/register" : "/auth/login",
        {
          method: "POST",
          body: JSON.stringify(payload)
        }
      );

      localStorage.setItem(tokenStorageKey, data.token);
      localStorage.setItem(userStorageKey, JSON.stringify(data.user));
      setToken(data.token);
      setUser(data.user);
      setPassword("");
      setMessage("Sessao iniciada com sucesso.");
      try {
        await retryPendingStudySession(data.token);
      } catch (pendingError) {
        setError(
          pendingError instanceof Error
            ? `Login realizado; o estudo pendente ainda nao foi salvo: ${pendingError.message}`
            : "Login realizado; o estudo pendente ainda nao foi salvo."
        );
      }
      await loadSessions(data.token);
      try {
        await loadSettings(data.token, true);
      } catch {
        setError("Login realizado, mas não foi possível carregar suas configurações.");
      }
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "Erro ao autenticar usuario."
      );
    } finally {
      setIsLoading(false);
    }
  }

  function logout() {
    localStorage.removeItem(tokenStorageKey);
    localStorage.removeItem(userStorageKey);
    setToken(null);
    setUser(null);
    setSessions([]);
    setSummary({ totalSessions: 0, totalSeconds: 0, totalMinutes: 0 });
    setTimerStatus("idle");
    setStartedAt(null);
    completionHandledRef.current = false;
    recordedSecondsRef.current = 0;
    clearPauseAlertTimeout();
    setShowPauseAlert(false);
    setShowReport(false);
    setShowHistory(false);
    setShowSettings(false);
    setSettings(defaultSettings);
    setSettingsDraft(defaultSettings);
    setSettingsError("");
    setTimerMinutes(defaultSettings.defaultTimerMinutes);
    setSecondsLeft(defaultSettings.defaultTimerMinutes * 60);
    setMessage("");
    setError("");
  }

  function startTimer() {
    setError("");
    setMessage("");

    if (!title.trim()) {
      setError("Informe um título para iniciar o timer e conseguir salvar seu processo.");
      return;
    }

    completionHandledRef.current = false;
    recordedSecondsRef.current = 0;
    clearPauseAlertTimeout();
    setShowPauseAlert(false);
    setStartedAt(new Date());
    elapsedBeforeRunRef.current = 0;
    runningSinceRef.current = Date.now();
    setSecondsLeft(timerMinutes * 60);
    setTimerStatus("running");
  }

  function pauseTimer() {
    if (runningSinceRef.current !== null) {
      elapsedBeforeRunRef.current += Math.floor(
        (Date.now() - runningSinceRef.current) / 1000
      );
      runningSinceRef.current = null;
      setSecondsLeft(
        Math.max(0, timerMinutes * 60 - elapsedBeforeRunRef.current)
      );
    }
    setTimerStatus("paused");
    setShowPauseAlert(false);
    schedulePauseAlert();
  }

  function resumeTimer() {
    runningSinceRef.current = Date.now();
    clearPauseAlertTimeout();
    setShowPauseAlert(false);
    setTimerStatus("running");
  }

  function resetTimer() {
    runningSinceRef.current = null;
    elapsedBeforeRunRef.current = 0;
    setTimerStatus("idle");
    setStartedAt(null);
    setSecondsLeft(timerMinutes * 60);
    completionHandledRef.current = false;
    recordedSecondsRef.current = 0;
    clearPauseAlertTimeout();
    setShowPauseAlert(false);
  }

  function keepPaused() {
    setShowPauseAlert(false);
    clearPauseAlertTimeout();
  }

  function openSettings() {
    setSettingsDraft(settings);
    setSettingsError("");
    setShowSettings(true);
  }

  async function previewCompletionSound() {
    settingsPreviewAudioRef.current?.pause();

    const audio = new Audio(completionSoundPaths[settingsDraft.completionSound]);
    audio.volume = settingsDraft.completionSoundVolume / 100;
    settingsPreviewAudioRef.current = audio;
    setSettingsError("");

    audio.addEventListener(
      "ended",
      () => {
        if (settingsPreviewAudioRef.current === audio) {
          settingsPreviewAudioRef.current = null;
        }
      },
      { once: true }
    );

    try {
      await audio.play();
    } catch {
      if (settingsPreviewAudioRef.current === audio) {
        settingsPreviewAudioRef.current = null;
      }

      setSettingsError("O navegador bloqueou a prévia do som.");
    }
  }

  async function saveSettings() {
    if (!token) {
      return;
    }

    const numericSettings = [
      settingsDraft.defaultTimerMinutes,
      settingsDraft.completionSoundVolume,
      settingsDraft.pauseAlertMinutes,
      settingsDraft.dailyGoalMinutes
    ];

    if (numericSettings.some((value) => !Number.isInteger(value))) {
      setSettingsError("Preencha os valores numéricos com números inteiros.");
      return;
    }

    setIsSavingSettings(true);
    setSettingsError("");

    try {
      const data = await requestApi<SettingsResponse>(
        "/settings",
        {
          method: "PUT",
          body: JSON.stringify(settingsDraft)
        },
        token
      );

      const savedSettings = normalizeSettings(data.settings);

      setSettings(savedSettings);
      setSettingsDraft(savedSettings);

      if (timerStatus === "idle") {
        setTimerMinutes(savedSettings.defaultTimerMinutes);
        setSecondsLeft(savedSettings.defaultTimerMinutes * 60);
      }

      setShowSettings(false);
      setMessage("Configurações salvas.");
      setError("");
    } catch (caughtError) {
      setSettingsError(
        caughtError instanceof Error
          ? caughtError.message
          : "Não foi possível salvar as configurações."
      );
    } finally {
      setIsSavingSettings(false);
    }
  }

  async function playCompletionSound() {
    const audio = completionAudioRef.current;

    if (!audio || !settings.completionSoundEnabled) {
      return;
    }

    audio.currentTime = 0;

    try {
      await audio.play();
    } catch {
      setMessage("Tempo concluído. O navegador bloqueou o som automaticamente.");
    }
  }

  async function saveSession(
    durationInSeconds: number,
    sessionStartedAt?: Date
  ): Promise<boolean> {
    if (!token) {
      setError("Faça login para salvar seu estudo.");
      return false;
    }

    if (!title.trim()) {
      setError("Informe um título para o estudo.");
      return false;
    }

    setIsLoading(true);
    setError("");
    setMessage("");

    try {
      const start = sessionStartedAt ?? new Date();
      const finished = new Date(start.getTime() + durationInSeconds * 1000);
      const sessionPayload = {
        title,
        subject,
        durationInSeconds,
        startedAt: start.toISOString(),
        finishedAt: finished.toISOString(),
        notes
      };
      localStorage.setItem(
        pendingSessionStorageKey,
        JSON.stringify(sessionPayload)
      );

      await requestApi<StudySession>(
        "/study-sessions",
        {
          method: "POST",
          body: JSON.stringify(sessionPayload)
        },
        token
      );
      localStorage.removeItem(pendingSessionStorageKey);

      recordedSecondsRef.current += durationInSeconds;
      try {
        await loadSessions(token);
      } catch {
        // The POST succeeded; avoid creating a duplicate when history refresh fails.
      }
      setNotes("");
      setMessage(
        `Estudo de ${formatDuration(durationInSeconds)} registrado no histórico.`
      );
      return true;
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "Erro ao salvar registro."
      );
      return false;
    } finally {
      setIsLoading(false);
    }
  }

  async function saveManualSession() {
    if (timerStatus === "idle" || !startedAt) {
      setError("Inicie o timer antes de salvar um registro manual.");
      setMessage("");
      return;
    }

    if (!title.trim()) {
      setError("Informe um título para o estudo.");
      setMessage("");
      return;
    }

    const totalDurationInSeconds = timerMinutes * 60;
    const elapsedSeconds = totalDurationInSeconds - secondsLeft;
    const unsavedSeconds = elapsedSeconds - recordedSecondsRef.current;

    if (unsavedSeconds <= 0) {
      setError("Não há novo tempo estudado para salvar.");
      setMessage("");
      return;
    }

    if (timerStatus === "running") {
      pauseTimer();
    }

    const segmentStartedAt = new Date(
      startedAt.getTime() + recordedSecondsRef.current * 1000
    );
    await saveSession(unsavedSeconds, segmentStartedAt);
  }

  async function deleteSession(id: string) {
    if (!token) {
      return;
    }

    setIsLoading(true);
    setError("");
    setMessage("");

    try {
      await requestApi<null>(
        `/study-sessions/${id}`,
        {
          method: "DELETE"
        },
        token
      );
      await loadSessions(token);
      setMessage("Registro removido.");
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "Erro ao remover registro."
      );
    } finally {
      setIsLoading(false);
    }
  }

  function renderSessionCard(session: StudySession) {
    return (
      <article className="session-card" key={session.id}>
        <div>
          <h3>{session.title}</h3>
          <p>
            {session.subject || "Sem matéria"} -{" "}
            {formatDuration(getSessionDurationInSeconds(session))}
          </p>
          {session.notes && (
            <p className="session-notes">
              <strong>Observação:</strong> {session.notes}
            </p>
          )}
          <span>{formatDateTime(session.startedAt)}</span>
        </div>
        <button
          aria-label={`Remover ${session.title}`}
          className="delete-button"
          onClick={() => deleteSession(session.id)}
          type="button"
        >
          X
        </button>
      </article>
    );
  }

  if (!user || !token) {
    return (
      <main className="auth-page">
        <section className="auth-panel">
          <div className="brand-block">
            <span className="brand-mark">TE</span>
            <div>
              <h1>Timer Estudo</h1>
              <p>Site para ajudar a registrar as horas do seu foco de estudos diários. Aproveite, meu amor!!</p>
            </div>
          </div>

          <form className="auth-form" onSubmit={handleAuth}>
            <div className="mode-tabs" aria-label="Modo de acesso">
              <button
                className={authMode === "login" ? "active" : ""}
                type="button"
                onClick={() => setAuthMode("login")}
              >
                Login
              </button>
              <button
                className={authMode === "register" ? "active" : ""}
                type="button"
                onClick={() => setAuthMode("register")}
              >
                Cadastro
              </button>
            </div>

            {authMode === "register" && (
              <label>
                Nome
                <input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="Seu nome"
                  required
                />
              </label>
            )}

            <label>
              E-mail
              <input
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="Seuemail@email.com"
                required
                type="email"
              />
            </label>

            <label>
              Senha
              <input
                value={password}
                minLength={6}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="Mínimo 6 caracteres"
                required
                type="password"
              />
            </label>

            {error && <p className="feedback error">{error}</p>}
            {message && <p className="feedback success">{message}</p>}

            <button className="primary-button" disabled={isLoading} type="submit">
              {isLoading
                ? "Aguarde..."
                : authMode === "register"
                  ? "Criar conta"
                  : "Entrar"}
            </button>
          </form>
        </section>
      </main>
    );
  }

  return (
    <main
      className={`dashboard ${settings.reduceAnimations ? "reduce-animations" : ""}`}
    >
      {showPauseAlert && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <section className="pause-modal">
            <div className="alert-icon" aria-hidden="true">
              !
            </div>
            <div>
              <span className="eyebrow">Pausa longa</span>
              <h2>Hora de voltar aos estudos</h2>
              <p>
                Você está com o timer pausado há mais de {settings.pauseAlertMinutes}{" "}
                minutos. Retome a sessão para não perder o ritmo.
              </p>
            </div>
            <div className="modal-actions">
              <button className="primary-button" onClick={resumeTimer} type="button">
                Retomar
              </button>
              <button className="ghost-button" onClick={keepPaused} type="button">
                Continuar pausado
              </button>
            </div>
          </section>
        </div>
      )}
      {showReport && (
        <div
          className="modal-backdrop report-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setShowReport(false);
            }
          }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="report-title"
        >
          <section className="report-modal">
            <header className="report-header">
              <div>
                <span className="eyebrow">Relatório</span>
                <h2 id="report-title">Resumo de atividade</h2>
              </div>
              <button
                aria-label="Fechar relatório"
                className="report-close"
                onClick={() => setShowReport(false)}
                type="button"
              >
                X
              </button>
            </header>

            <div className="report-summary">
              <article>
                <span>Tempo focado</span>
                <strong>{formatDuration(summary.totalSeconds)}</strong>
                <small>em todas as sessões</small>
              </article>
              <article>
                <span>Dias acessados</span>
                <strong>{report.accessedDays}</strong>
                <small>com estudo registrado</small>
              </article>
              <article>
                <span>Sequência atual</span>
                <strong>
                  {report.currentStreak} {report.currentStreak === 1 ? "dia" : "dias"}
                </strong>
                <small>estudando sem perder o ritmo</small>
              </article>
            </div>

            <div className="daily-goal">
              <div>
                <span>Meta de hoje</span>
                <strong>
                  {formatDuration(report.todaySeconds)} de{" "}
                  {formatMinutes(settings.dailyGoalMinutes)}
                </strong>
              </div>
              <div className="daily-goal-track">
                <div
                  style={{
                    width: `${Math.min(
                      (report.todaySeconds /
                        (settings.dailyGoalMinutes * 60)) *
                        100,
                      100
                    )}%`
                  }}
                />
              </div>
            </div>

            <div className="report-chart-heading">
              <div>
                <span className="eyebrow">Horas de foco</span>
                <h3>Últimos 7 dias</h3>
              </div>
              <span>
                {formatDuration(
                  report.chartDays.reduce(
                    (total, day) => total + day.seconds,
                    0
                  )
                )}
              </span>
            </div>

            <div className="report-chart-scroll">
              <div
                className="report-chart"
                role="img"
                aria-label="Gráfico do tempo estudado nos últimos sete dias"
              >
                {report.chartDays.map((day) => {
                  const barHeight =
                    day.seconds === 0
                      ? 0
                      : Math.max(
                          (day.seconds / report.maxDailySeconds) * 100,
                          7
                        );

                  return (
                    <div className="report-chart-day" key={day.key}>
                      <span className="report-chart-value">
                        {day.seconds > 0
                          ? formatDuration(day.seconds)
                          : "0s"}
                      </span>
                      <div className="report-chart-track">
                        <div
                          className="report-chart-bar"
                          style={{ height: `${barHeight}%` }}
                        />
                      </div>
                      <strong>{day.label}</strong>
                      <small>{day.dayNumber}</small>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        </div>
      )}
      {showHistory && (
        <div
          className="modal-backdrop report-backdrop history-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setShowHistory(false);
            }
          }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="history-title"
        >
          <section className="report-modal history-modal">
            <header className="report-header">
              <div>
                <span className="eyebrow">Histórico</span>
                <h2 id="history-title">Todos os registros</h2>
              </div>
              <button
                aria-label="Fechar histórico"
                className="report-close"
                onClick={() => setShowHistory(false)}
                type="button"
              >
                X
              </button>
            </header>

            <div className="history-content">
              {historyGroups.length === 0 ? (
                <p className="empty-state">Nenhum estudo registrado ainda.</p>
              ) : (
                historyGroups.map((group) => (
                  <section className="history-day" key={group.dayKey}>
                    <div className="history-day-heading">
                      <div>
                        <h3>{group.label}</h3>
                        <span>
                          {group.sessions.length}{" "}
                          {group.sessions.length === 1 ? "sessão" : "sessões"}
                        </span>
                      </div>
                      <strong>{formatDuration(group.totalSeconds)}</strong>
                    </div>
                    <div className="history-day-list">
                      {group.sessions.map(renderSessionCard)}
                    </div>
                  </section>
                ))
              )}
            </div>
          </section>
        </div>
      )}
      {showSettings && (
        <div
          className="modal-backdrop settings-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setShowSettings(false);
            }
          }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="settings-title"
        >
          <section className="settings-modal">
            <header className="report-header">
              <div>
                <span className="eyebrow">Preferências</span>
                <h2 id="settings-title">Configurações</h2>
              </div>
              <button
                aria-label="Fechar configurações"
                className="report-close"
                onClick={() => setShowSettings(false)}
                type="button"
              >
                X
              </button>
            </header>

            <div className="settings-content">
              <section className="settings-section">
                <div className="settings-section-heading">
                  <h3>Timer e metas</h3>
                  <p>Defina os tempos usados nas suas sessões.</p>
                </div>
                <div className="settings-grid">
                  <label>
                    Duração padrão
                    <div className="number-setting">
                      <input
                        max={720}
                        min={1}
                        onChange={(event) =>
                          setSettingsDraft((current) => ({
                            ...current,
                            defaultTimerMinutes: Number(event.target.value)
                          }))
                        }
                        type="number"
                        value={settingsDraft.defaultTimerMinutes}
                      />
                      <span>min</span>
                    </div>
                  </label>
                  <label>
                    Alerta de pausa
                    <div className="number-setting">
                      <input
                        max={120}
                        min={1}
                        onChange={(event) =>
                          setSettingsDraft((current) => ({
                            ...current,
                            pauseAlertMinutes: Number(event.target.value)
                          }))
                        }
                        type="number"
                        value={settingsDraft.pauseAlertMinutes}
                      />
                      <span>min</span>
                    </div>
                  </label>
                  <label>
                    Meta diária
                    <div className="number-setting">
                      <input
                        max={1440}
                        min={1}
                        onChange={(event) =>
                          setSettingsDraft((current) => ({
                            ...current,
                            dailyGoalMinutes: Number(event.target.value)
                          }))
                        }
                        type="number"
                        value={settingsDraft.dailyGoalMinutes}
                      />
                      <span>min</span>
                    </div>
                  </label>
                </div>
              </section>

              <section className="settings-section">
                <div className="settings-section-heading">
                  <h3>Som de conclusão</h3>
                  <p>Escolha como o aviso será reproduzido.</p>
                </div>
                <label className="toggle-setting">
                  <span>
                    <strong>Ativar som</strong>
                    <small>Tocar a comemoração ao concluir o timer.</small>
                  </span>
                  <input
                    checked={settingsDraft.completionSoundEnabled}
                    onChange={(event) => {
                      if (!event.target.checked) {
                        settingsPreviewAudioRef.current?.pause();
                        settingsPreviewAudioRef.current = null;
                      }

                      setSettingsDraft((current) => ({
                        ...current,
                        completionSoundEnabled: event.target.checked
                      }));
                    }}
                    type="checkbox"
                  />
                  <span className="toggle-control" aria-hidden="true" />
                </label>
                <div className="sound-choice">
                  <label>
                    Toque
                    <select
                      disabled={!settingsDraft.completionSoundEnabled}
                      onChange={(event) => {
                        settingsPreviewAudioRef.current?.pause();
                        settingsPreviewAudioRef.current = null;
                        setSettingsDraft((current) => ({
                          ...current,
                          completionSound: event.target.value as CompletionSound
                        }));
                      }}
                      value={settingsDraft.completionSound}
                    >
                      <option value="disco">Disco</option>
                      <option value="mario">Mario</option>
                      <option value="vitoria">Vitória</option>
                      <option value="congrats">Congrats</option>
                      <option value="voila">Voila</option>
                      <option value="bob1">Bob1</option>
                      <option value="bob2">Bob2</option>
                      <option value="hanna">Hannah</option>
                    </select>
                  </label>
                  <button
                    className="secondary-button sound-preview-button"
                    disabled={!settingsDraft.completionSoundEnabled}
                    onClick={() => void previewCompletionSound()}
                    type="button"
                  >
                    Ouvir prévia
                  </button>
                </div>
                <label className="volume-setting">
                  <span>
                    Volume
                    <strong>{settingsDraft.completionSoundVolume}%</strong>
                  </span>
                  <input
                    disabled={!settingsDraft.completionSoundEnabled}
                    max={100}
                    min={0}
                    onChange={(event) =>
                      setSettingsDraft((current) => ({
                        ...current,
                        completionSoundVolume: Number(event.target.value)
                      }))
                    }
                    type="range"
                    value={settingsDraft.completionSoundVolume}
                  />
                </label>
              </section>

              <section className="settings-section settings-toggles">
                <label className="toggle-setting">
                  <span>
                    <strong>Início automático</strong>
                    <small>Iniciar o timer ao entrar no painel.</small>
                  </span>
                  <input
                    checked={settingsDraft.autoStartTimer}
                    onChange={(event) =>
                      setSettingsDraft((current) => ({
                        ...current,
                        autoStartTimer: event.target.checked
                      }))
                    }
                    type="checkbox"
                  />
                  <span className="toggle-control" aria-hidden="true" />
                </label>
                <label className="toggle-setting">
                  <span>
                    <strong>Reduzir animações</strong>
                    <small>Desativar a pulsação do aro durante o foco.</small>
                  </span>
                  <input
                    checked={settingsDraft.reduceAnimations}
                    onChange={(event) =>
                      setSettingsDraft((current) => ({
                        ...current,
                        reduceAnimations: event.target.checked
                      }))
                    }
                    type="checkbox"
                  />
                  <span className="toggle-control" aria-hidden="true" />
                </label>
              </section>
            </div>

            {settingsError && <p className="feedback error">{settingsError}</p>}

            <div className="settings-actions">
              <button
                className="ghost-button"
                disabled={isSavingSettings}
                onClick={() => setShowSettings(false)}
                type="button"
              >
                Cancelar
              </button>
              <button
                className="primary-button"
                disabled={isSavingSettings}
                onClick={saveSettings}
                type="button"
              >
                {isSavingSettings ? "Salvando..." : "Salvar configurações"}
              </button>
            </div>
          </section>
        </div>
      )}
      <header className="topbar">
        <div>
          <span className="eyebrow">Timer Estudo</span>
          <h1>Boa sessão, {user.name}!</h1>
        </div>
        <div className="topbar-actions">
          <button
            className="secondary-button"
            onClick={() => setShowReport(true)}
            type="button"
          >
            Relatório
          </button>
          <button className="secondary-button" onClick={openSettings} type="button">
            Configurações
          </button>
          <button className="ghost-button" onClick={logout} type="button">
            Sair
          </button>
        </div>
      </header>

      <section className="summary-grid">
        <article>
          <span>Sessões</span>
          <strong>{summary.totalSessions}</strong>
        </article>
        <article>
          <span>Tempo total</span>
          <strong>{formatDuration(summary.totalSeconds)}</strong>
        </article>
        <article>
          <span>Progresso atual</span>
          <strong>{progress}%</strong>
        </article>
      </section>

      <section className="work-area">
        <div className="timer-panel">
          <div className="timer-header">
            <div>
              <span className="eyebrow">Foco ativo</span>
              <h2>Sessão principal</h2>
            </div>
            <div className={`status-pill ${timerStatus}`}>
              {getTimerStatusLabel(timerStatus)}
            </div>
          </div>

          <div
            className={`timer-orbit ${timerStatus}`}
            style={{ "--progress": `${progress}%` } as CSSProperties}
          >
            <div className="timer-core">
              <span>{timerMinutes} min</span>
              <strong>{formatClock(secondsLeft)}</strong>
              <small>{progress}% completo</small>
            </div>
          </div>

          <div className="progress-track" aria-label="Progresso do timer">
            <div style={{ width: `${progress}%` }} />
          </div>

          <div className="timer-controls">
            <label>
              Minutos
              <input
                disabled={timerStatus !== "idle"}
                min={1}
                onChange={(event) => setTimerMinutes(Number(event.target.value))}
                type="number"
                value={timerMinutes}
              />
            </label>
            <label>
              Título
              <input
                onChange={(event) => setTitle(event.target.value)}
                value={title}
              />
            </label>
            <label>
              Matéria
              <input
                onChange={(event) => setSubject(event.target.value)}
                placeholder="Opcional"
                value={subject}
              />
            </label>
            <label className="wide-field">
              Observações
              <textarea
                onChange={(event) => setNotes(event.target.value)}
                placeholder="Opcional"
                rows={3}
                value={notes}
              />
            </label>
          </div>

          <div className="action-row">
            {timerStatus === "idle" && (
              <button className="primary-button" onClick={startTimer} type="button">
                Iniciar timer
              </button>
            )}
            {timerStatus === "running" && (
              <button className="secondary-button" onClick={pauseTimer} type="button">
                Pausar
              </button>
            )}
            {timerStatus === "paused" && (
              <button className="primary-button" onClick={resumeTimer} type="button">
                Continuar
              </button>
            )}
            <button className="ghost-button" onClick={resetTimer} type="button">
              Reiniciar
            </button>
            <button
              className="secondary-button"
              disabled={isLoading || timerStatus === "idle"}
              onClick={() => void saveManualSession()}
              type="button"
            >
              Salvar manual
            </button>
          </div>

          {error && <p className="feedback error">{error}</p>}
          {message && <p className="feedback success">{message}</p>}
        </div>

        <aside className="history-panel">
          <div className="section-heading history-panel-heading">
            <div>
              <span className="eyebrow">Hoje</span>
              <h2>Registros de estudo</h2>
            </div>
            <button
              className="ghost-button history-open-button"
              onClick={() => setShowHistory(true)}
              type="button"
            >
              Ver histórico completo
            </button>
          </div>

          <div className="session-list">
            {todaySessions.length === 0 ? (
              <p className="empty-state">Nenhum estudo registrado hoje.</p>
            ) : (
              todaySessions.map(renderSessionCard)
            )}
          </div>
        </aside>
      </section>
    </main>
  );
}
