import { Text, View } from 'react-native'
import { AppActionButton } from '@/components/app-action-button'
import { appStyles } from '@/constants/app-styles'
import { useSession } from '@/features/session/session-provider'
import { useSeekerWallet } from '@/components/seeker-wallet-provider'
import { AccountFeatureGetBalance } from '@/features/account/account-feature-get-balance'
import { ellipsify } from '@/utils/ellipsify'

/** M2 screen: sign in with Solana against the BeCall backend and show the profile. */
export function SessionFeatureIndex() {
  const { profile, loading, lastFaucet, signIn, signOut } = useSession()
  const { account } = useSeekerWallet()

  if (loading) return <Text>Loading session...</Text>

  if (!profile) {
    return (
      <View style={appStyles.stack}>
        <Text style={appStyles.title}>BeCall</Text>
        <AppActionButton
          title="Sign in with Solana"
          onPress={async () => {
            const res = await signIn()
            return {
              title: 'Signed in',
              status: 'success',
              description: `Signed in as ${ellipsify(res.profile.wallet)}`,
            } as const
          }}
        />
      </View>
    )
  }

  return (
    <View style={appStyles.stack}>
      <Text style={appStyles.title}>BeCall profile</Text>
      <View style={appStyles.card}>
        <Text>Signed in as {ellipsify(profile.wallet)}</Text>
        <Text>
          Level {profile.level} · {profile.exp} EXP · streak {profile.streak}
        </Text>
        <Text>{profile.verifiedSeeker ? '✓ Verified Seeker' : 'Not a verified Seeker'}</Text>
        {profile.skrHolder ? <Text>SKR holder</Text> : null}
        {lastFaucet ? <Text>Devnet top-up: {describeFaucet(lastFaucet)}</Text> : null}
        {account ? <AccountFeatureGetBalance address={account.address} /> : null}
      </View>
      <AppActionButton title="Sign out" onPress={signOut} />
    </View>
  )
}

function describeFaucet(f: NonNullable<ReturnType<typeof useSession>['lastFaucet']>) {
  if (f.status === 'sent') return `0.02 SOL sent (${ellipsify(f.signature)})`
  if (f.status === 'skipped') return `not needed (${f.reason})`
  return 'failed, will retry next sign-in'
}
