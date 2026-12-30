package app.concurrent.android.data

import android.util.AtomicFile
import androidx.core.util.writeBytes
import java.io.File
import java.io.FileNotFoundException

/**
 * Something that is kept encrypted, and is written whole or not at all. One that is there and cannot be read is not the same as
 * none: the keystore may work again in a moment, and only with what is in it can the keys be given back to the server.
 */
internal class SealedFile(file: File, private val cipher: KeyCipher) {
    private val file = AtomicFile(file)

    /** [none] when there is no file, and null when it cannot be read. Then nothing may be written over it. */
    fun <T : Any> read(none: T, parse: (String) -> T): T? {
        repeat(TRIES) { tried ->
            if (tried > 0) Thread.sleep(AGAIN_MS)
            try {
                return parse(String(cipher.decrypt(file.readFully())))
            } catch (e: Exception) {
                if (e is FileNotFoundException && !file.baseFile.exists()) return none
            }
        }
        return null
    }

    /**
     * For what somebody has just set up. A phone that lost the key of its keystore, or whose file is damaged, begins again with
     * [none]. While the keystore does not work at all it throws, and what is there stays.
     */
    fun <T : Any> readOrBegin(none: T, parse: (String) -> T): T {
        read(none, parse)?.let { return it }
        if (runCatching { cipher.encrypt(ByteArray(0)) }.isFailure) cipher.renew()
        // It may have come back meanwhile.
        return read(none, parse) ?: none
    }

    fun write(text: String) = file.writeBytes(cipher.encrypt(text.toByteArray()))

    fun delete() = file.delete()

    private companion object {
        const val TRIES = 3
        const val AGAIN_MS = 50L
    }
}
