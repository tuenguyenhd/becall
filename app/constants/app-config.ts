import { DappIdentity } from '@solana-mobile/seeker-connect-react-native'
import {
  createSolanaDevnet,
  createSolanaLocalnet,
  createSolanaTestnet,
  SolanaCluster,
} from '@wallet-ui/react-native-kit'

export class AppConfig {
  static apiUrl = process.env.EXPO_PUBLIC_API_URL ?? 'https://becall-api.ted-233.workers.dev'
  static identity: DappIdentity = {
    name: 'BeCall',
    uri: 'https://becall-api.ted-233.workers.dev',
    icon: 'icon.png',
  }
  static networks: SolanaCluster[] = [
    createSolanaDevnet({ url: 'https://api.devnet.solana.com' }),
    createSolanaLocalnet({ url: 'http://localhost:8899' }),
    createSolanaTestnet({ url: 'https://api.testnet.solana.com' }),
  ]
}
