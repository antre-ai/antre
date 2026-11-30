package ai.antre.push

import java.util.Base64
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

/** RFC 8291 section 5 example, the same one the iOS tests use. */
class PushCryptoTest {
  private fun decode(text: String) = Base64.getUrlDecoder().decode(text)

  private val keys = RawKeyPair(
    privateKey = decode("q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94"),
    publicKey = decode("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"),
  )
  private val auth = decode("BTBZMqHH6r4Tts7J_aSIgg")
  private val message = decode(
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
  )

  @Test
  fun theRfcExampleDecrypts() {
    assertEquals(
      "When I grow up, I want to be a watermelon",
      String(PushCrypto.decrypt(message, keys, auth)),
    )
  }

  @Test
  fun aTamperedMessageIsRefused() {
    val tampered = message.copyOf()
    tampered[tampered.size - 1] = (tampered[tampered.size - 1].toInt() xor 1).toByte()
    assertThrows(Exception::class.java) { PushCrypto.decrypt(tampered, keys, auth) }
  }

  @Test
  fun aTruncatedMessageIsRefused() {
    assertThrows(PushCryptoException::class.java) { PushCrypto.decrypt(message.copyOf(40), keys, auth) }
  }

  @Test
  fun theWrongAuthSecretIsRefused() {
    assertThrows(Exception::class.java) { PushCrypto.decrypt(message, keys, ByteArray(16)) }
  }

  @Test
  fun generatedKeysHaveTheDaemonsSizes() {
    val generated = PushCrypto.generate()
    assertEquals(32, generated.privateKey.size)
    assertEquals(65, generated.publicKey.size)
    assertEquals(4.toByte(), generated.publicKey[0])
  }
}
