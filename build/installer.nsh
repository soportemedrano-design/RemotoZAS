; Ganchos del instalador NSIS de RemotoZAS.

!macro customUnInstall
  ; Quita el inicio automático con Windows, salvo cuando la desinstalación forma
  ; parte de una actualización (la nueva versión conserva el ajuste).
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "RemotoZAS"
  ${endIf}
!macroend
