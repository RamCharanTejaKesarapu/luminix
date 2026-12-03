package com.luminixmobile

import android.app.Activity
import android.os.Bundle
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * Required by Android Health Connect to present clear purpose limitation
 * and privacy disclosures before/during permission review.
 */
class PermissionsRationaleActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val scroll = ScrollView(this)
    val container = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(48, 64, 48, 64)
    }

    val title = TextView(this).apply {
      text = "Luminix Health Connect Privacy & Purpose Disclosure"
      textSize = 20f
    }
    val body = TextView(this).apply {
      text = "\nLuminix requests read-only access to the health categories you explicitly enable " +
        "(activity, heart metrics, sleep sessions, and body measurements) solely to synchronize " +
        "your personal wellness dashboard and provide non-medical Luna AI coaching.\n\n" +
        "• You can revoke any category at any time in Android Health Connect or Luminix Privacy Settings.\n" +
        "• Luminix never fabricates or sells health data and supports full JSON export & permanent erasure."
      textSize = 15f
    }

    container.addView(title)
    container.addView(body)
    scroll.addView(container)
    setContentView(scroll)
  }
}
