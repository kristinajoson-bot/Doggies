import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, Alert, AppState, Linking, Share, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { useFonts } from 'expo-font';
import { Fredoka_600SemiBold } from '@expo-google-fonts/fredoka';
import { Nunito_500Medium, Nunito_600SemiBold, Nunito_700Bold, Nunito_800ExtraBold } from '@expo-google-fonts/nunito';

import {
  acceptDuel, cancelDuel, companyBoard, getChallenge, type Challenge, myAllTimeBowls, challengeColleague, chooseDog, declineDuel, tugColleagues, createPack, myDuels, packInvite, packFromInvite, joinPackByInvite, inviteToken, getHome,  leavePack, packBoard, packPeople, renamePack, getStatus, giveStepConsent, isReviewEmail, joinCompany, listDogs, monthWindow, sendCode, setDisplayName,
  setOnBoard, signInForReview, signOut, supabase, syncSteps, verifyCode, walkerBoard, withdrawStepConsent,
  type CompanyRow, type Dog, type Duel, type Home, type Pack, type Walker,
} from './src/backend';
import { connect, healthStoreName, readDailySteps } from './src/steps';
import {
  Celebrate, ChallengesScreen, ChooseDogPopup, type PackActions, type TugActions, DogScreen, DogsScreen, ImpactScreen, LeaderboardScreen, MILESTONES, MeScreen, TodayScreen,
} from './src/screens';
import { TabIcon, Waves } from './src/ui/art';
import { Btn, Glow, TopBar } from './src/ui/kit';
import { C, F, S, glow } from './src/ui/theme';

type Tab = 'today' | 'rivals' | 'packs' | 'impact' | 'me';
type View_ =
  | { kind: 'loading' }
  | { kind: 'email' }
  | { kind: 'code'; email: string }
  | { kind: 'consent'; companyName: string }
  | { kind: 'app' };

const TABS: [Tab, string][] = [['today', 'Today'], ['rivals', 'Challenges'], ['packs', 'Leaderboard'], ['impact', 'Impact'], ['me', 'Me']];
const source = Platform.OS === 'ios' ? 'apple_health' : 'health_connect';

export default function App() {
  const [fontsReady] = useFonts({
    Fredoka_600SemiBold, Nunito_500Medium, Nunito_600SemiBold, Nunito_700Bold, Nunito_800ExtraBold,
  });
  const [view, setView] = useState<View_>({ kind: 'loading' });
  const { width: winW, height: winH } = useWindowDimensions();
  const [tab, setTab] = useState<Tab>('today');
  const [sub, setSub] = useState<{ kind: 'dogs' } | { kind: 'dog'; dog: Dog } | null>(null);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [home, setHome] = useState<Home | null>(null);
  const [dogs, setDogs] = useState<Dog[]>([]);
  const [walkers, setWalkers] = useState<Walker[]>([]);
  const [packs, setPacks] = useState<Pack[]>([]);
  const [inviteLink, setInviteLink] = useState<string | null>(null); // pack invite token waiting to be used
  const [duels, setDuels] = useState<Duel[]>([]);
  const [lbStart, setLbStart] = useState<'walkers' | 'packs' | 'companies'>('walkers');
  const [lbPack, setLbPack] = useState<string | null>(null);
  const [companies, setCompanies] = useState<CompanyRow[]>([]);
  const [allTime, setAllTime] = useState<number | null>(null);
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const chRef = useRef<Challenge | null>(null);
  const [userEmail, setUserEmail] = useState('');
  const [askDog, setAskDog] = useState(false);
  const [celebrate, setCelebrate] = useState<{ bowls: number; steps: number; stage?: string } | null>(null);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const loadAll = useCallback(async () => {
    const [h, d, w, k, t, c, all] = await Promise.all([getHome(), listDogs(), walkerBoard(), packBoard().catch(() => [] as Pack[]), myDuels().catch(() => [] as Duel[]),
      companyBoard().catch(() => [] as CompanyRow[]), myAllTimeBowls().catch(() => null)]);
    const ch = await getChallenge().catch(() => null);
    setChallenge(ch);
    chRef.current = ch;
    if (ch) {
      // Celebrate once at each hidden difficulty step (names not shown, only bowls).
      const key = `fursteps.stage.${ch.from}`;
      const seenStage = Number((await SecureStore.getItemAsync(key)) ?? 1);
      if (ch.stage > seenStage) setCelebrate({ bowls: ch.bowlsFilled, steps: 0, stage: ch.stage === 4 ? 'every bowl filled' : `${ch.bowlsFilled} bowls filled` });
      await SecureStore.setItemAsync(key, String(ch.stage));
    }
    setHome(h);
    setDogs(d);
    setWalkers(w);
    setCompanies(c);
    setAllTime(all);
    setPacks(k);
    setDuels(t);
    return h;
  }, []);

  // A new bowl since the last time this phone looked shows the celebration.
  async function checkNewBowls(h: Home | null) {
    if (!h || chRef.current) return;
    const key = `fursteps.bowls.${h.roundFrom}`;
    const seen = Number((await SecureStore.getItemAsync(key)) ?? 0);
    if (h.myBowls > seen) setCelebrate({ bowls: h.myBowls - seen, steps: h.monthSteps });
    await SecureStore.setItemAsync(key, String(h.myBowls));
  }

  async function syncFromHealth(askFirst: boolean) {
    if (askFirst && !(await connect())) throw new Error(`${healthStoreName} isn't available or access was not given.`);
    const { days } = await readDailySteps();
    await syncSteps(days, source);
    await checkNewBowls(await loadAll());
  }

  async function afterSignIn() {
    const { data } = await supabase.auth.getUser();
    setUserEmail(data.user?.email ?? '');
    let status = await getStatus();
    if (!status) {
      await joinCompany();
      status = await getStatus();
    }
    if (!status) throw new Error('Could not join your workplace');
    if (!status.hasStepConsent) return setView({ kind: 'consent', companyName: status.companyName });
    setView({ kind: 'app' });
    await loadAll();
    await syncFromHealth(true).catch(() => undefined);
  }

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      if (!data.session) return setView({ kind: 'email' });
      afterSignIn().catch((e) => {
        setError(e instanceof Error ? e.message : String(e));
        setView({ kind: 'email' });
      });
    });
  }, []);

  // Pick up new steps whenever the app comes back to the front.
  useEffect(() => {
    const s = AppState.addEventListener('change', (st) => {
      if (st === 'active' && view.kind === 'app') syncFromHealth(true).catch(() => undefined);
    });
    return () => s.remove();
  }, [view.kind]);

  // Opening a pack invite link (fursteps.com/join/<token>) asks "Join <pack>?" once signed in.
  useEffect(() => {
    Linking.getInitialURL().then((u) => { const t = inviteToken(u); if (t) setInviteLink(t); }).catch(() => undefined);
    const sub = Linking.addEventListener('url', ({ url }) => { const t = inviteToken(url); if (t) setInviteLink(t); });
    return () => sub.remove();
  }, []);
  useEffect(() => {
    if (!home || !inviteLink) return;
    const t = inviteLink;
    setInviteLink(null);
    packFromInvite(t).then((k) => {
      if (!k) return Alert.alert('This invite link has expired', 'Or it is for another workplace. Ask the person who sent it for a new one.');
      if (k.isMine) return Alert.alert(`You're already in ${k.name}`);
      Alert.alert(`Join ${k.name}?`, `${k.walkers} ${k.walkers === 1 ? 'walker' : 'walkers'} so far.`, [
        { text: 'Not now', style: 'cancel' },
        { text: 'Join', onPress: () => { packRun(async () => { await joinPackByInvite(t); await loadAll(); setLbStart('packs'); setLbPack(null); setTab('packs'); }); } },
      ]);
    }).catch((e) => Alert.alert("That didn't work", e instanceof Error ? e.message : String(e)));
  }, [home, inviteLink]);

  if (!fontsReady) return <View style={{ flex: 1, backgroundColor: C.bg }} />;

  const myDog = home?.dogId ? dogs.find((d) => d.id === home.dogId) ?? null : null;
  const goTab = (t: Tab) => { setSub(null); setTab(t); if (t === 'packs') { setLbStart('walkers'); setLbPack(null); } scroll.current?.scrollTo({ y: 0, animated: false }); };

  if (view.kind !== 'app' || !home) {
    return (
      <Glow>
        <ScrollView contentContainerStyle={[S.page, { paddingTop: 64, gap: 18 }]} keyboardShouldPersistTaps="handled">
          <TopBar />
          {view.kind === 'loading' || (view.kind === 'app' && !home) ? (
            <Text style={S.muted}>Loading your bowl…</Text>
          ) : view.kind === 'email' ? (
            <>
              <Text style={[S.h1, { fontSize: 32, lineHeight: 38 }]}>Walk. Fill a bowl. Feed a rescue dog.</Text>
              <Text style={[S.p, { fontSize: 16 }]}>Every scoop you unlock is a bowl of food for a shelter dog. Walk on your own, or take on your colleagues.</Text>
              <View style={a.form}>
                <Text style={S.label}>Your work email</Text>
                <TextInput style={S.input} value={email} onChangeText={setEmail} placeholder="you@company.com" placeholderTextColor={C.muted}
                  autoCapitalize="none" autoComplete="email" keyboardType="email-address" />
                {isReviewEmail(email) && (
                  <>
                    <Text style={S.label}>Password</Text>
                    <TextInput style={S.input} value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" />
                  </>
                )}
                {error && <Text style={S.err}>{error}</Text>}
                <Btn kind="coral" busy={busy} label={isReviewEmail(email) ? 'Sign in' : 'Email me a code'} onPress={() => run(async () => {
                  if (isReviewEmail(email)) {
                    await signInForReview(password);
                    await afterSignIn();
                  } else {
                    await sendCode(email);
                    setCode('');
                    setView({ kind: 'code', email });
                  }
                })} />
              </View>
              <Text style={[S.p, { fontSize: 12, textAlign: 'center' }]}>Free for staff. We only read your step count.</Text>
            </>
          ) : view.kind === 'code' ? (
            <>
              <Text style={S.h1}>Check your email</Text>
              <View style={a.form}>
                <Text style={S.p}>We sent a sign-in code to <Text style={S.bold}>{view.email}</Text>.</Text>
                <TextInput style={[S.input, { fontFamily: F.monoBold, fontSize: 22, letterSpacing: 0.8, textAlign: 'center' }]} value={code} onChangeText={(t) => setCode(t.replace(/\D/g, ''))}
                  placeholder="Code" placeholderTextColor={C.line} keyboardType="number-pad" autoComplete="one-time-code" maxLength={10} />
                {error && <Text style={S.err}>{error}</Text>}
                <Btn kind="coral" busy={busy} label="Sign in" onPress={() => run(async () => {
                  await verifyCode(view.email, code);
                  await afterSignIn();
                })} />
              </View>
              <Btn label="Use a different email" kind="light" onPress={() => { setError(null); setView({ kind: 'email' }); }} />
            </>
          ) : view.kind === 'consent' ? (
            <>
              <Text style={S.h1}>Your steps, your choice</Text>
              <View style={a.form}>
                <Text style={S.p}>FurSteps reads one number per day from {healthStoreName}: your step total. No location, no heart rate.</Text>
                <Text style={S.p}>{view.companyName} only sees team totals, never your steps. Teams under 5 people show no step totals unless everyone agrees.</Text>
                <Text style={S.p}>Steps typed in by hand don't count. You can withdraw any time, and your step history is then deleted.</Text>
                <Text style={S.p}>Joining is optional and not a condition of your job.</Text>
                {error && <Text style={S.err}>{error}</Text>}
                <Btn kind="coral" busy={busy} label="I agree, connect my steps" onPress={() => run(async () => {
                  await giveStepConsent();
                  setView({ kind: 'app' });
                  const fresh = await loadAll();
                  if (fresh && !fresh.dogId) setAskDog(true);
                  await syncFromHealth(true);
                })} />
              </View>
            </>
          ) : null}
        </ScrollView>
        <StatusBar style="dark" />
      </Glow>
    );
  }

  const pickDog = (id: string | null) => run(async () => {
    await chooseDog(id);
    await loadAll();
    setSub(null);
  });

  // Pack actions show problems in a pop-up, because the error line at the top is off screen down here.
  async function packRun(action: () => Promise<void>): Promise<boolean> {
    setBusy(true);
    try {
      await action();
      return true;
    } catch (e) {
      Alert.alert("That didn't work", e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(false);
    }
  }

  // Share the pack's invite link (only the creator can). Links last 14 days and only work inside the company.
  async function invitePack(id: string, name: string, reset = false) {
    try {
      const { url } = await packInvite(id, reset);
      await Share.share({ message: `Join my FurSteps pack "${name}"! Every step fills a bowl for a shelter dog. Tap to join: ${url}` });
    } catch (e) {
      Alert.alert("Couldn't make the invite link", e instanceof Error ? e.message : String(e));
    }
  }

  const packActions: PackActions = {
    create: (name) => packRun(async () => { const k = await createPack(name); await loadAll(); invitePack(k.id, name.trim()); }),
    rename: (k, name) => packRun(async () => { await renamePack(k.id, name); await loadAll(); }).then(() => undefined),
    people: (k) => packPeople(k.id),
    invite: (k) => { invitePack(k.id, k.name); },
    resetInvite: (k) => Alert.alert('Reset the invite link?', 'Old links stop working. You can share the new one straight away.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Reset', onPress: () => { invitePack(k.id, k.name, true); } },
    ]),
    leave: (k) => Alert.alert(`Leave ${k.name}?`, 'To come back, ask for an invite link.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Leave', style: 'destructive', onPress: () => { packRun(async () => { await leavePack(k.id); await loadAll(); }); } },
    ]),
  };
  let body;
  if (sub?.kind === 'dogs') {
    body = <DogsScreen dogs={dogs} current={home.dogId} busy={busy} onPick={pickDog} onMeet={(d) => setSub({ kind: 'dog', dog: d })} onBack={() => setSub(null)} />;
  } else if (sub?.kind === 'dog') {
    body = <DogScreen dog={sub.dog} mine={home.dogId === sub.dog.id} busy={busy} onPick={() => pickDog(sub.dog.id)} onBack={() => setSub({ kind: 'dogs' })} onAll={() => setSub({ kind: 'dogs' })} />;
  } else if (tab === 'today') {
    body = (
      <TodayScreen home={home} challenge={challenge} dog={myDog} healthName={healthStoreName} busy={busy}
        onDogs={() => setSub(myDog ? { kind: 'dog', dog: myDog } : { kind: 'dogs' })}
        onCelebrate={(m) => setCelebrate({ bowls: MILESTONES.indexOf(m) + 1, steps: m })} />
    );
  } else if (tab === 'rivals') {
    const tug: TugActions = {
      colleagues: tugColleagues,
      create: (id, n) => packRun(async () => { await challengeColleague(id, n); await loadAll(); }),
      accept: (d) => packRun(async () => { await acceptDuel(d.id); await loadAll(); }),
      decline: (d) => Alert.alert('Decline this challenge?', `${d.opponentName ?? 'Your colleague'} won't be told why.`, [
        { text: 'Keep it', style: 'cancel' },
        { text: 'Decline', style: 'destructive', onPress: () => { packRun(async () => { await declineDuel(d.id); await loadAll(); }); } },
      ]),
      cancel: (d) => Alert.alert('Cancel this challenge?', 'It will disappear for both of you.', [
        { text: 'Keep it', style: 'cancel' },
        { text: 'Cancel challenge', style: 'destructive', onPress: () => { packRun(async () => { await cancelDuel(d.id); await loadAll(); }); } },
      ]),
    };
    body = <ChallengesScreen packs={packs} duels={duels} tug={tug} busy={busy} dogs={dogs} myDogId={home.dogId} packActions={packActions} onPacks={() => { setLbStart('packs'); setLbPack(null); setTab('packs'); }}
      onOpenPack={(k) => { setLbStart('packs'); setLbPack(k.id); setTab('packs'); }} />;
  } else if (tab === 'packs') {
    body = <LeaderboardScreen days={challenge?.daysElapsed ?? null} myAvg={challenge?.myAvg ?? null} onScrollTo={(y) => setTimeout(() => scroll.current?.scrollTo({ y, animated: true }), 50)} key={`${lbStart}-${lbPack}`} startOn={lbStart} startPack={lbPack} walkers={walkers} packs={packs} companies={companies} onBoard={home.onBoard} companyName={home.companyName} busy={busy} dogs={dogs} actions={packActions}
      onJoin={() => run(async () => { await setOnBoard(true); await loadAll(); })} />;
  } else if (tab === 'impact') {
    body = <ImpactScreen home={home} dog={myDog} allTime={allTime} onDogs={() => setSub({ kind: 'dogs' })} onMeet={(d) => setSub({ kind: 'dog', dog: d })} />;
  } else {
    body = (
      <MeScreen home={home} email={userEmail} busy={busy}
        onSaveName={(n) => run(async () => { await setDisplayName(n); await loadAll(); })}
        onBoardChange={(on) => run(async () => { await setOnBoard(on); await loadAll(); })}
        onWithdraw={() => run(async () => { await withdrawStepConsent(); setHome(null); setView({ kind: 'consent', companyName: home.companyName }); })}
        onSignOut={() => run(async () => { await signOut(); setHome(null); setTab('today'); setView({ kind: 'email' }); })} />
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <Waves width={winW} height={winH} />
      <ScrollView ref={scroll} contentContainerStyle={[S.page, { paddingTop: 60, paddingBottom: 100 }]} contentInsetAdjustmentBehavior="never" alwaysBounceVertical={false} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive"
        refreshControl={<RefreshControl refreshing={false} tintColor={C.pink} onRefresh={() => run(() => syncFromHealth(false))} />}>
        <TopBar />
        {error && <Text style={S.err}>{error}</Text>}
        {body}
      </ScrollView>
      <View style={a.nav}>
        {TABS.map(([t, label]) => {
          const on = tab === t && !sub;
          return (
            <Pressable key={t} style={[a.tab, on && a.tabOn]} onPress={() => goTab(t)} accessibilityRole="tab" accessibilityState={{ selected: on }}>
              <TabIcon tab={t} color={on ? C.pink : C.fg} />
              <Text style={[a.tabText, on && { fontFamily: F.bodyBold }]}>{label}</Text>
            </Pressable>
          );
        })}
      </View>
      {busy && <ActivityIndicator style={{ position: 'absolute', top: 64, right: 20 }} color={C.pink} />}
      <Celebrate stage={celebrate?.stage} visible={!!celebrate} bowls={celebrate?.bowls ?? 0} steps={celebrate?.steps ?? 0} dogName={myDog?.name ?? null}
        onDone={() => setCelebrate(null)} onMore={() => { setCelebrate(null); goTab('impact'); }} />
      <ChooseDogPopup visible={askDog && !celebrate} dogs={dogs} busy={busy} onLater={() => setAskDog(false)}
        onPick={(id) => run(async () => { await chooseDog(id); setAskDog(false); await loadAll(); })} />
      <StatusBar style="dark" />
    </View>
  );
}

const a = StyleSheet.create({
  form: { backgroundColor: C.bg, borderWidth: 1, borderColor: C.line, borderRadius: 24, padding: 16, gap: 12, ...glow(C.pink, 28, 0.3) },
  nav: { position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', justifyContent: 'space-evenly', backgroundColor: '#ffffff', borderTopWidth: 0, paddingTop: 8, paddingBottom: 28, paddingHorizontal: 10 },
  tab: { alignItems: 'center', justifyContent: 'center', gap: 3, minHeight: 52, minWidth: 56 },
  tabText: { fontFamily: F.body, fontSize: 12, color: C.fg },
  tabOn: { backgroundColor: C.pinkSoft, borderRadius: 18, paddingHorizontal: 10 },
});
