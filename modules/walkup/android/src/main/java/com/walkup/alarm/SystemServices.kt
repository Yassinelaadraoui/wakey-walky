package com.walkup.alarm

import android.content.Context

/** Non-null system service lookup (these services always exist on phones running API 26+). */
internal inline fun <reified T : Any> Context.service(): T =
  getSystemService(T::class.java) ?: error("System service ${T::class.java.simpleName} unavailable")
