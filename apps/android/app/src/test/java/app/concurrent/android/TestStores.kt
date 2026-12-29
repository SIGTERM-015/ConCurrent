package app.concurrent.android

import android.content.Context
import androidx.work.Configuration
import androidx.work.WorkManager
import app.concurrent.android.data.KeyCipher
import app.concurrent.android.data.WidgetKeyStore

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

/** There is no keystore here, and nobody starts the workers. */
fun prepareStores(context: Context, cipher: KeyCipher = PlainCipher) {
    WidgetKeyStore.setTestCipherOverride(cipher)
    runCatching { WorkManager.initialize(context, Configuration.Builder().build()) }
}
