; An update runs the uninstaller too, and has to keep the choice to start with Windows.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${APP_ID}"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "${APP_ID}"
    ; Gives nxm:// links back to the program that had them, if they still come to this app. See src/main/nexus/links.ts.
    Push $0
    Push $1
    ReadRegStr $0 HKCU "Software\Classes\nxm" "GameLibraryBefore"
    ReadRegStr $1 HKCU "Software\Classes\nxm\shell\open\command" ""
    ${if} $0 != ""
      DeleteRegValue HKCU "Software\Classes\nxm" "GameLibraryBefore"
      ${if} $1 == '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
        StrCpy $0 $0 "" 1
        ${if} $0 == ""
          DeleteRegKey HKCU "Software\Classes\nxm"
        ${else}
          WriteRegStr HKCU "Software\Classes\nxm\shell\open\command" "" $0
        ${endIf}
      ${endIf}
    ${endIf}
    Pop $1
    Pop $0
  ${endIf}
!macroend
