package app.concurrent.android

import android.content.Context
import androidx.work.Configuration
import androidx.work.WorkManager
import app.concurrent.android.data.KeyCipher
import app.concurrent.android.data.WidgetKeyStore
import java.security.ProviderException
import javax.crypto.AEADBadTagException

/** Leaves what is stored as it is, so that a test can read and write it. */
object PlainCipher : KeyCipher {
    override fun encrypt(plaintext: ByteArray) = plaintext
    override fun decrypt(ciphertext: ByteArray) = ciphertext
}

/** Hides what is stored, for the tests that look whether it is hidden. */
object XorCipher : KeyCipher {
    override fun encrypt(plaintext: ByteArray) = plaintext.map { (it.toInt() xor 0x5A).toByte() }.toByteArray()
    override fun decrypt(ciphertext: ByteArray) = encrypt(ciphertext)
}

/** A keystore that can fail for a moment, lose its key, or have one that it cannot use any more. */
class FickleCipher : KeyCipher {
    /** How many of the next readings fail. */
    var blinks = 0
    /** Nothing works. */
    var away = false
    /** The key is there, and does nothing until there is another. */
    var broken = false
    private var key: Byte = 1

    fun loseKey() { key++ }
    override fun renew() {
        if (away) throw ProviderException()
        broken = false
        loseKey()
    }
    override fun encrypt(plaintext: ByteArray): ByteArray {
        if (away || broken) throw ProviderException()
        return byteArrayOf(key) + plaintext
    }
    override fun decrypt(ciphertext: ByteArray): ByteArray {
        if (away || broken || blinks-- > 0) throw ProviderException()
        if (ciphertext.first() != key) throw AEADBadTagException()
        return ciphertext.copyOfRange(1, ciphertext.size)
    }
}

/** There is no keystore here, and nobody starts the workers. */
fun prepareStores(context: Context, cipher: KeyCipher = PlainCipher) {
    WidgetKeyStore.setTestCipherOverride(cipher)
    runCatching { WorkManager.initialize(context, Configuration.Builder().build()) }
}
