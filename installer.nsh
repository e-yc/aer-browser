; Tells Windows that Aer is a web browser, so that it can be chosen under
; Settings > Apps > Default apps. Written for the current user only.
!macro customInstall
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Aer" "" "Aer"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Aer\shell\open\command" "" '"$INSTDIR\Aer.exe"'
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Aer\DefaultIcon" "" "$INSTDIR\Aer.exe,0"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Aer\Capabilities" "ApplicationName" "Aer"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Aer\Capabilities" "ApplicationDescription" "Aer, a personal browser"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Aer\Capabilities" "ApplicationIcon" "$INSTDIR\Aer.exe,0"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Aer\Capabilities\URLAssociations" "http" "AerURL"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Aer\Capabilities\URLAssociations" "https" "AerURL"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Aer\Capabilities\FileAssociations" ".html" "AerURL"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Aer\Capabilities\FileAssociations" ".htm" "AerURL"
  WriteRegStr HKCU "Software\RegisteredApplications" "Aer" "Software\Clients\StartMenuInternet\Aer\Capabilities"
  WriteRegStr HKCU "Software\Classes\AerURL" "" "Aer web page"
  WriteRegStr HKCU "Software\Classes\AerURL" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\AerURL\DefaultIcon" "" "$INSTDIR\Aer.exe,0"
  WriteRegStr HKCU "Software\Classes\AerURL\shell\open\command" "" '"$INSTDIR\Aer.exe" "%1"'
!macroend

!macro customUnInstall
  DeleteRegKey HKCU "Software\Clients\StartMenuInternet\Aer"
  DeleteRegValue HKCU "Software\RegisteredApplications" "Aer"
  DeleteRegKey HKCU "Software\Classes\AerURL"
!macroend
